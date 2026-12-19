//! Feature `accounts`: the accounts a plugin asks for by type, `accounts`, and the scopes of
//! each type it needs, saying why. The host signs the user in through an account plugin that
//! provides the type (OAuth 2's authorization code flow with PKCE, the browser coming back to this
//! computer, or keys the user enters, see `account_types`), keeps the tokens or keys, and gives the
//! plugin access to the account. A plugin never sees a token or a key: a `net/fetch` request names
//! an account as `{account:<type>}` where the type's [`crate::AccountType::place`] says it goes
//! (the `Authorization` header's value unless it says otherwise), which the host fills in once the
//! request is checked and a scope of the access covers it, refreshing a token first when it's about
//! to expire. A service
//! whose token endpoint wants a client secret is reached through Local Network's token exchange,
//! which holds the secret: a secret can't ship inside an app people download.

use std::net::{Ipv4Addr, Ipv6Addr};

use rustc_hash::FxHashSet;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use url::{Host, Url};

use crate::manifest::{NAME_RULE, invalid, is_name, shown, unique_names};
use crate::{Capability, Feature, Manifest, ManifestError};

/// What a `net/fetch` request says to name an account, as the whole of a header's or a query
/// parameter's value: `{account:<type>}` (see [`account_placeholder`]).
pub const ACCOUNT_PLACEHOLDER: &str = "{account:";

/// What `value` names when it's an account's placeholder by type, `{account:<type>}` or
/// `{account:<type>/<access id>}`: the account type (a name), and the access when it says which
/// (8 lowercase hex digits). `None` for anything else.
pub fn account_placeholder(value: &str) -> Option<(&str, Option<&str>)> {
    let named = value.strip_prefix(ACCOUNT_PLACEHOLDER)?.strip_suffix('}')?;
    let (kind, access) = match named.split_once('/') {
        Some((kind, access)) => (kind, Some(access)),
        None => (named, None),
    };
    let is_access = |a: &str| a.len() == 8 && a.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    (is_name(kind) && access.is_none_or(is_access)).then_some((kind, access))
}

/// Where Local Network's token exchange is, the only one an account type may name: its path, then
/// the service's id. The host posts it what it would have sent the service's token endpoint, and the
/// website adds its client secret for the service and answers what the service did.
const EXCHANGE_ORIGIN: &str = "https://localnetwork.computer";
const EXCHANGE_PATH: &str = "/api/token-exchange/";

/// Plugin to host (feature `accounts`): [`EnsureAccount`] -> [`Ensured`].
pub const ACCOUNTS_ENSURE: &str = "accounts/ensure";

// Every plugin written with the SDK has it: what's an account in a request is the host's to fill,
// and what more of one it may use the host's to ask.
pub(crate) const FEATURE: Feature =
    Feature { name: "accounts", methods: &[], sends: &[ACCOUNTS_ENSURE], contributed: |m| !m.accounts.is_empty() };

/// `accounts/ensure`: that the plugin may use `scopes` (the type's, by name, of those its
/// `accounts` asks for) of the account its access of the type names, its default for the type
/// unless it names another. The host answers which it may use and which the user declined, asking
/// the user about the rest first where it can (which takes as long as they do), and otherwise
/// fails as a `net/fetch` request naming the account would (`access` or `scope`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct EnsureAccount {
    /// The account type (`google`).
    #[serde(rename = "type")]
    pub kind: String,
    /// The type's scopes it wants to use, by name (`youtube-upload`), each one its `accounts`
    /// entry for the type asks for.
    pub scopes: Vec<String>,
    /// The access, by its id (8 lowercase hex digits), when it isn't the default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access: Option<String>,
}

/// What `accounts/ensure` answers: each scope it asked about, by name, in one list or the other.
/// Never a token.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Ensured {
    /// It may use these.
    pub allowed: Vec<String>,
    /// The user (or the service) declined these: they're not asked about again until the user
    /// gives them.
    pub declined: Vec<String>,
}

/// `accounts`: an account type a plugin asks for, the scopes of it it needs and why, and those
/// it can do without.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct AccountNeed {
    /// The account type (`google`), which an account plugin provides.
    #[serde(rename = "type")]
    pub name: String,
    /// The type's scopes it needs, by name (`youtube-upload`).
    pub scopes: Vec<String>,
    /// Why it needs them, shown when the user gives it access.
    pub reason: String,
    /// Scopes it asks for besides, which the user may leave out.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub optional: Vec<OptionalScopes>,
}

/// `"optional": [{ "scopes": ["read"], "reason": "..." }]`: scopes a plugin can do without, and what
/// they're for.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct OptionalScopes {
    /// The type's scopes, by name.
    pub scopes: Vec<String>,
    /// What they're for, shown when the user is asked for them.
    pub reason: String,
}

/// Where an account type's access token goes in a `net/fetch` request: `"token": { "scheme":
/// "OAuth" }` or `"token": { "query": "access_token" }`. The request names the account there, and
/// only there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum TokenPlace {
    /// The `Authorization` header, as this scheme and the token (`OAuth <token>`).
    Scheme(String),
    /// This query parameter's value (`?access_token=<token>`), for a service that takes it only
    /// there (Mixcloud).
    Query(String),
}

impl Default for TokenPlace {
    fn default() -> TokenPlace {
        TokenPlace::Scheme("Bearer".into())
    }
}

impl TokenPlace {
    pub(crate) fn is_bearer(&self) -> bool {
        *self == TokenPlace::default()
    }
}

/// The lowest [`crate::AccountType::redirect_port`]: one below it is a system service's, which a
/// program run by a user can't listen on everywhere.
const LOWEST_PORT: u16 = 1024;

/// `url` as the host's HTTP client reads it, when an account type's endpoint may be there: https, or
/// http on this computer for a test server (which the host reaches only in tests), with no user
/// name or password.
pub(crate) fn endpoint(url: &str) -> Option<Url> {
    let plain = !url.chars().any(|c| c.is_whitespace() || c.is_control());
    let parsed = Url::parse(url).ok().filter(|u| plain && !names_a_user(u))?;
    let this_computer = match parsed.host()? {
        Host::Domain(name) => name == "localhost",
        Host::Ipv4(ip) => ip == Ipv4Addr::LOCALHOST,
        Host::Ipv6(ip) => ip == Ipv6Addr::LOCALHOST,
    };
    match parsed.scheme() {
        "https" => Some(parsed),
        "http" if this_computer => Some(parsed),
        _ => None,
    }
}

/// Whether `url` names a user or a password, which the host sends to no server: not an account's
/// endpoint, nor in a plugin's `net/fetch`.
pub fn names_a_user(url: &Url) -> bool {
    !url.username().is_empty() || url.password().is_some()
}

/// Why the host sends nothing to `url`: it isn't https (but on this computer, in tests), or it
/// names a user or a password.
pub fn not_plain_https(url: &str) -> String {
    format!("{url:?} isn't an https:// address without a user name or password")
}

/// Whether `url` is Local Network's token exchange for a service, or the same path on this
/// computer for a test server. Nowhere else: the host sends it the user's codes and refresh
/// tokens, and any other server taking them would only be a token endpoint by another name.
fn is_exchange(url: &str) -> bool {
    let Some(parsed) = endpoint(url) else { return false };
    let ours = parsed.scheme() == "http" || parsed.origin().ascii_serialization() == EXCHANGE_ORIGIN;
    let service = parsed.path().strip_prefix(EXCHANGE_PATH).unwrap_or_default();
    let named = !service.is_empty() && service.bytes().all(|b| matches!(b, b'a'..=b'z' | b'0'..=b'9' | b'-'));
    ours && named && parsed.query().is_none() && parsed.fragment().is_none()
}

/// `accounts`: each type a name, asked for once; its scopes and each optional group's, one at
/// least, names, none asked for twice; why, for each; and a `net:` capability for the requests
/// their tokens go into.
pub(crate) fn validate(m: &Manifest) -> Result<(), ManifestError> {
    let at = "accounts";
    unique_names(at, "type", m.accounts.iter().map(|x| x.name.as_str()).enumerate())?;
    for (i, x) in m.accounts.iter().enumerate() {
        let at = format!("{at}[{i}]");
        let optional =
            x.optional.iter().enumerate().map(|(k, o)| (format!("{at}.optional[{k}]"), &o.scopes, &o.reason));
        let mut asked = FxHashSet::default();
        for (at, scopes, reason) in [(at.clone(), &x.scopes, &x.reason)].into_iter().chain(optional) {
            shown(format!("{at}.reason"), reason)?;
            if scopes.is_empty() {
                return Err(invalid(format!("{at}.scopes"), "asks for a scope at least"));
            }
            for (j, scope) in scopes.iter().enumerate() {
                let at = format!("{at}.scopes[{j}]");
                if !is_name(scope) {
                    return Err(invalid(at, format!("{scope:?} isn't a name: {NAME_RULE}")));
                }
                if !asked.insert(scope) {
                    return Err(invalid(at, format!("{scope:?} is asked for twice")));
                }
            }
        }
    }
    let ungranted = !m.accounts.is_empty() && !m.capabilities.iter().any(|c| matches!(c, Capability::Net(_)));
    match ungranted {
        true => Err(invalid(format!("{at}[0]"), "goes into net/fetch requests, which needs a net:<host> capability")),
        false => Ok(()),
    }
}

/// Each of `urls` (`at.key`), where it's given, an [`endpoint`].
pub(crate) fn endpoints<'a>(
    at: &str,
    urls: impl IntoIterator<Item = (&'a str, Option<&'a str>)>,
) -> Result<(), ManifestError> {
    for (key, url) in urls {
        if let Some(url) = url.filter(|u| endpoint(u).is_none()) {
            return Err(invalid(format!("{at}.{key}"), not_plain_https(url)));
        }
    }
    Ok(())
}

/// Tokens (at `at`) traded at one place: `token_url`, or `token_exchange` when that's Local
/// Network's token exchange.
pub(crate) fn token_endpoint(
    at: &str,
    token_url: Option<&str>,
    token_exchange: Option<&str>,
) -> Result<(), ManifestError> {
    match (token_url, token_exchange) {
        (None, None) => Err(invalid(format!("{at}.token_url"), "is missing, and so is token_exchange")),
        (Some(_), Some(_)) => Err(invalid(format!("{at}.token_exchange"), "goes in token_url's place, not beside it")),
        (None, Some(url)) if !is_exchange(url) => {
            let why =
                format!("{url:?} isn't Local Network's token exchange ({EXCHANGE_ORIGIN}{EXCHANGE_PATH}<service>)");
            Err(invalid(format!("{at}.token_exchange"), why))
        }
        _ => Ok(()),
    }
}

/// What [`is_query_name`] takes.
const QUERY_NAME_RULE: &str = "a query parameter's name: letters, digits, -, ., _ and ~";

/// Whether `name` is letters, digits and `allowed`, one at least.
fn spelled(name: &str, allowed: &str) -> bool {
    !name.is_empty() && name.bytes().all(|b| b.is_ascii_alphanumeric() || allowed.as_bytes().contains(&b))
}

/// A query parameter's name, kept to what no query has to escape, so a request names it as the
/// service does.
fn is_query_name(name: &str) -> bool {
    spelled(name, "-._~")
}

/// `token` (at `at.token`) a place a request can name it: a scheme is an HTTP token (RFC 9110),
/// a parameter's name an [`is_query_name`].
pub(crate) fn token_place(at: &str, token: &TokenPlace) -> Result<(), ManifestError> {
    let (key, name, fits, rule) = match token {
        TokenPlace::Scheme(s) => {
            ("scheme", s, spelled(s, "!#$%&'*+-.^_`|~"), "a scheme: one word, like Bearer or OAuth")
        }
        TokenPlace::Query(q) => ("query", q, is_query_name(q), QUERY_NAME_RULE),
    };
    match fits {
        true => Ok(()),
        false => Err(invalid(format!("{at}.token.{key}"), format!("{name:?} isn't {rule}"))),
    }
}

/// `port` (at `at.redirect_port`), where it's given, one a program may listen on.
pub(crate) fn redirect_port(at: &str, port: Option<u16>) -> Result<(), ManifestError> {
    match port.filter(|p| *p < LOWEST_PORT) {
        Some(port) => {
            let why = format!("is {LOWEST_PORT} or more: {port} is a system service's");
            Err(invalid(format!("{at}.redirect_port"), why))
        }
        None => Ok(()),
    }
}
