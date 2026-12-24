//! Finding an account's DID from its handle, and its servers from the DID, for signing in and
//! [`super::repo::resolve`].
//!
//! A handle is resolved from its own DNS (the `_atproto.<handle>` TXT record, asked of the DNS
//! servers the system is set to use) or its own `/.well-known/atproto-did`, never by asking
//! Bluesky's AppView, which jacquard falls back to by default. The DNS lookup is ours:
//! jacquard 0.12.2's `with_system_dns` builds a resolver with no name servers, which finds
//! nothing, and doesn't take one from outside.

use std::cell::RefCell;
use std::net::SocketAddr;

use hickory_resolver::TokioResolver;
use hickory_resolver::config::{NameServerConfig, ResolverConfig};
use hickory_resolver::proto::rr::RData;
use jacquard_common::BosStr;
use jacquard_common::deps::fluent_uri::Uri;
use jacquard_common::http_client::HttpClient;
use jacquard_common::types::did::Did;
use jacquard_common::types::ident::AtIdentifier;
use jacquard_common::types::string::Handle;
use jacquard_identity::JacquardResolver;
use jacquard_identity::resolver::{
    self, DidDocResponse, HandleStep, IdentityError, IdentityErrorKind, IdentityResolver, PlcSource, ResolverOptions,
};
use jacquard_oauth::dpop::DpopExt;
use jacquard_oauth::resolver::OAuthResolver;

use super::net::Http;
use crate::Result;
use crate::net::runtime;

/// jacquard's resolver, with a handle looked up in DNS first.
pub(crate) struct Resolver {
    /// Asked for a handle's `/.well-known/atproto-did` alone, a DID's document, and every request.
    jacquard: JacquardResolver<Http>,
    /// `None` when the system's DNS settings can't be read: handles are then found by their web
    /// address alone.
    dns: Option<TokioResolver>,
}

/// The resolver, whose requests go only to public https addresses with `public_only` (signing in,
/// where the servers are whatever the handle's DID document says).
pub(crate) fn resolver(public_only: bool) -> Result<Resolver> {
    // Only tests set stand-ins, and `cfg!` leaves them and what they build out of a release.
    let stand_ins = if cfg!(test) { THREAD_IDENTITY.with(|s| s.borrow().clone()) } else { None };
    let stand_in = |plc: &str| PlcSource::PlcDirectory {
        base: Uri::parse(format!("{plc}/")).expect("a stand-in PLC directory's address"),
    };
    let Some((dns, plc)) = stand_ins else {
        return Ok(match test_plc() {
            Some(plc) => Resolver::new(Http::new(false)?, system_dns(), stand_in(&plc)),
            None => Resolver::new(Http::new(public_only)?, system_dns(), PlcSource::default()),
        });
    };
    let _guard = runtime().enter();
    Ok(Resolver::new(Http::new(false)?, Some(dns_at(dns)), stand_in(&plc)))
}

/// The environment variable naming the PLC directory the CLI's tests stand in, which is also the
/// data server every DID document it gives names. Read only with debug assertions (the tests'
/// builds).
pub const TEST_PLC: &str = "LOCALLIBRARY_TEST_PLC";

/// [`TEST_PLC`]'s address, in a build with debug assertions that sets it.
fn test_plc() -> Option<String> {
    let set = cfg!(debug_assertions).then(|| std::env::var(TEST_PLC).ok()).flatten();
    set.filter(|v| !v.trim().is_empty())
}

/// The DNS servers the system is set to use, or `None` when its DNS settings can't be read.
pub(crate) fn system_dns() -> Option<TokioResolver> {
    let _guard = runtime().enter();
    TokioResolver::builder_tokio().and_then(|builder| builder.build()).ok()
}

thread_local! {
    /// The DNS server and PLC directory this thread's lookups ask instead, wherever they are:
    /// tests' stand-ins on this computer, so none reaches the network.
    static THREAD_IDENTITY: RefCell<Option<(SocketAddr, String)>> = const { RefCell::new(None) };
}

/// Whether `url` is on this thread's stand-in PLC directory, or [`TEST_PLC`]'s, which is the data
/// server its DID documents name unless a test says otherwise: the one place on this computer a
/// request found from a DID document goes.
pub(crate) fn on_stand_in(url: &str) -> bool {
    let origin = |url: &str| reqwest::Url::parse(url).map(|u| u.origin()).ok();
    let thread = cfg!(test).then(|| THREAD_IDENTITY.with(|s| s.borrow().as_ref().map(|(_, plc)| plc.clone())));
    thread.flatten().or_else(test_plc).is_some_and(|plc| origin(&plc).is_some_and(|o| origin(url) == Some(o)))
}

/// The data server `did`'s document names, as jacquard's `pds_for_did` finds it (with its check
/// that the document is `did`'s), but reading the document the way signing in does
/// (`resolve_ident_owned` on a borrowed identifier): `pds_for_did` parses it another way, which
/// would build a second DID document parser into the binary.
pub(crate) async fn pds_for(resolver: &Resolver, did: &Did) -> std::result::Result<String, Box<IdentityError>> {
    let doc = resolver.resolve_ident_owned(&AtIdentifier::Did(did.borrow())).await?;
    if doc.id.as_str() != did.as_str() {
        return Err(IdentityError::doc_id_mismatch(did.clone(), doc).into());
    }
    let pds = doc.pds_endpoint().ok_or_else(|| IdentityError::missing_pds_endpoint(did.as_str()))?;
    Ok(pds.as_str().to_string())
}

/// A DNS resolver asking only the server at `server`, made inside the runtime.
fn dns_at(server: SocketAddr) -> TokioResolver {
    let mut config = NameServerConfig::udp(server.ip());
    config.connections[0].port = server.port();
    TokioResolver::builder_with_config(ResolverConfig::from_name_servers(vec![config]), Default::default())
        .build()
        .expect("a resolver asking one server")
}

impl Resolver {
    fn new(http: Http, dns: Option<TokioResolver>, plc: PlcSource) -> Resolver {
        // jacquard's own DNS step asks Cloudflare's DNS over HTTPS (without its `dns` feature) and
        // its last step asks Bluesky's AppView, so of a handle it's only asked the web address.
        let options = ResolverOptions {
            handle_order: vec![HandleStep::HttpsWellKnown],
            plc_source: plc,
            ..ResolverOptions::default()
        };
        Resolver { jacquard: JacquardResolver::new(http, options), dns }
    }

    /// The DID `handle`'s `_atproto` TXT record names, or why DNS gives none.
    async fn dns_did(&self, handle: &str) -> std::result::Result<Did, String> {
        self.txt_did(&format!("_atproto.{handle}")).await
    }

    /// The DID the TXT record `name` names (`did=…`), or why DNS gives none: a handle's
    /// `_atproto`, or a Lexicon authority's `_lexicon`.
    pub(crate) async fn txt_did(&self, name: &str) -> std::result::Result<Did, String> {
        let Some(dns) = &self.dns else {
            return Err(format!("{name} wasn't looked up: this computer's DNS settings couldn't be read"));
        };
        let answer = match dns.txt_lookup(format!("{name}.")).await {
            Ok(answer) => answer,
            Err(e) if e.is_no_records_found() => return Err(format!("DNS has no {name} record")),
            Err(e) => return Err(format!("DNS couldn't be asked for {name} ({e})")),
        };
        let txts = answer.answers().iter().filter_map(|record| match &record.data {
            RData::TXT(txt) => Some(txt.txt_data.iter().map(|s| String::from_utf8_lossy(s).into_owned())),
            _ => None,
        });
        did_in(txts.flatten()).ok_or_else(|| format!("DNS's {name} record has no did=… in it"))
    }
}

/// A handle neither its DNS nor its web address names a DID for: why DNS didn't, as
/// [`Resolver::dns_did`] says.
#[derive(Debug)]
pub(crate) struct HandleNotFound {
    pub(crate) handle: String,
    pub(crate) dns: String,
}

impl std::fmt::Display for HandleNotFound {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}, and https://{}/.well-known/atproto-did doesn't give a DID", self.dns, self.handle)
    }
}

impl std::error::Error for HandleNotFound {}

/// The DID in a TXT record's strings: the first `did=` one that holds a valid DID, as jacquard
/// reads them.
fn did_in(txts: impl IntoIterator<Item = String>) -> Option<Did> {
    txts.into_iter().find_map(|txt| Did::new_owned(txt.strip_prefix("did=")?).ok())
}

impl IdentityResolver for Resolver {
    fn options(&self) -> &ResolverOptions {
        self.jacquard.options()
    }

    async fn resolve_handle<S: BosStr + Sync>(&self, handle: &Handle<S>) -> resolver::Result<Did> {
        let dns = match self.dns_did(handle.as_str()).await {
            Ok(did) => return Ok(did),
            Err(why) => why,
        };
        self.jacquard.resolve_handle(handle).await.map_err(|e| match e.kind() {
            // jacquard's own word for it says neither what was asked nor what each answered.
            IdentityErrorKind::HandleResolutionExhausted => {
                let found = HandleNotFound { handle: handle.as_str().to_lowercase(), dns };
                IdentityError::new(IdentityErrorKind::HandleResolutionExhausted, Some(Box::new(found)))
            }
            _ => e,
        })
    }

    async fn resolve_did_doc<S: BosStr + Sync>(&self, did: &Did<S>) -> resolver::Result<DidDocResponse> {
        self.jacquard.resolve_did_doc(did).await
    }
}

impl HttpClient for Resolver {
    type Error = IdentityError;

    async fn send_http(
        &self,
        request: http::Request<Vec<u8>>,
    ) -> std::result::Result<http::Response<Vec<u8>>, IdentityError> {
        self.jacquard.send_http(request).await
    }
}

impl OAuthResolver for Resolver {}

impl DpopExt for Resolver {}

#[cfg(test)]
pub(crate) mod tests;
