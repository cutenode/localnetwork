use std::net::UdpSocket;
use std::sync::{Arc, Mutex};

use hegel::TestCase;
use hegel::generators as gs;
use hickory_resolver::proto::op::{Message, OpCode, ResponseCode};
use hickory_resolver::proto::rr::Record;
use hickory_resolver::proto::rr::rdata::TXT;
use jacquard_common::SmolStr;
use rustc_hash::FxHashMap;

use super::*;
use crate::atmosphere::block_on;

/// TXT records by name (lowercase, without the final dot), each record its strings.
pub(crate) type Records = Arc<Mutex<FxHashMap<String, Vec<Vec<String>>>>>;

/// A resolver whose DNS is [`dns`] `records`.
fn asking(records: Records) -> Resolver {
    Resolver::new(Http::new(true).unwrap(), Some(dns(records, ResponseCode::NXDomain)), PlcSource::default())
}

/// DNS from a server on this computer, answering with `records`, and `missing` for a name without
/// any.
pub(crate) fn dns(records: Records, missing: ResponseCode) -> TokioResolver {
    let _guard = runtime().enter();
    dns_at(dns_answering(records, missing))
}

/// This thread's lookups ask stand-ins ([`THREAD_IDENTITY`]) until it's dropped.
pub(crate) struct StandIns;

impl StandIns {
    /// DNS answering `records`, and the PLC directory at `plc`.
    pub(crate) fn at(records: Records, plc: &str) -> StandIns {
        let dns = dns_answering(records, ResponseCode::NXDomain);
        THREAD_IDENTITY.with(|s| *s.borrow_mut() = Some((dns, plc.to_string())));
        StandIns
    }
}

impl Drop for StandIns {
    fn drop(&mut self) {
        THREAD_IDENTITY.with(|s| *s.borrow_mut() = None);
    }
}

/// A DNS server on this computer answering with `records`, and `missing` for a name without any:
/// where it listens.
fn dns_answering(records: Records, missing: ResponseCode) -> SocketAddr {
    let socket = UdpSocket::bind("127.0.0.1:0").unwrap();
    let at = socket.local_addr().unwrap();
    std::thread::spawn(move || {
        let mut buf = [0; 4096];
        while let Ok((len, from)) = socket.recv_from(&mut buf) {
            let query = Message::from_vec(&buf[..len]).unwrap();
            let mut answer = Message::response(query.metadata.id, OpCode::Query);
            answer.metadata.recursion_desired = query.metadata.recursion_desired;
            answer.metadata.recursion_available = true;
            let name = query.queries[0].name().clone();
            answer.add_queries(query.queries);
            match records.lock().unwrap().get(name.to_ascii().trim_end_matches('.').to_lowercase().as_str()) {
                Some(found) => {
                    let txt =
                        |strings: &Vec<String>| RData::TXT(TXT::try_new(strings.iter().map(|s| s.as_bytes())).unwrap());
                    answer.add_answers(found.iter().map(|strings| Record::from_rdata(name.clone(), 60, txt(strings))));
                }
                None => answer.metadata.response_code = missing,
            }
            socket.send_to(&answer.to_vec().unwrap(), from).unwrap();
        }
    });
    at
}

/// Regression: a handle with a DNS record and no `/.well-known/atproto-did` wasn't found, as
/// jacquard's DNS resolver had no servers to ask, so signing in with it failed.
#[test]
fn a_handle_named_only_in_dns_is_found() {
    let records = Records::default();
    let found = vec![vec!["v=spf1 -all".to_string()], vec!["did=did:plc:uashgn65n5z7aqwk5cbuba5c".to_string()]];
    records.lock().unwrap().insert("_atproto.dj.test".into(), found);
    let handle = Handle::<SmolStr>::new_owned("dj.test").unwrap();
    let did = block_on(asking(records).resolve_handle(&handle)).unwrap();
    assert_eq!(did.as_str(), "did:plc:uashgn65n5z7aqwk5cbuba5c");
}

/// Without a DNS record, a handle is looked for at its own web address and nowhere else: not
/// Bluesky's AppView, and not jacquard's DNS over HTTPS. A `.test` name has no web address.
#[test]
fn a_handle_without_a_dns_record_is_only_looked_for_at_its_web_address() {
    let resolver = asking(Records::default());
    assert_eq!(resolver.options().handle_order, [HandleStep::HttpsWellKnown]);
    let handle = Handle::<SmolStr>::new_owned("nobody.test").unwrap();
    assert!(block_on(resolver.resolve_handle(&handle)).is_err());
}

/// A handle that isn't found says what each place it was looked for answered, and signing in
/// with it says so too, with what to try instead, rather than jacquard's "exhausted all
/// configured methods".
#[test]
fn a_handle_not_found_says_where_it_was_looked_for() {
    let records = Records::default();
    records.lock().unwrap().insert("_atproto.spf.test".into(), vec![vec!["v=spf1 -all".to_string()]]);
    let resolver = asking(records);
    let said = |handle: &str| {
        let handle = Handle::<SmolStr>::new_owned(handle).unwrap();
        let e = block_on(resolver.resolve_handle(&handle)).unwrap_err();
        crate::net::with_causes(&e)
    };
    let web = "https://nobody.test/.well-known/atproto-did doesn't give a DID";
    let nobody = said("Nobody.test");
    assert!(nobody.contains(&format!("DNS has no _atproto.nobody.test record, and {web}")), "{nobody}");
    let spf = said("spf.test");
    assert!(spf.contains("DNS's _atproto.spf.test record has no did=… in it"), "{spf}");

    let handle = Handle::<SmolStr>::new_owned("nobody.test").unwrap();
    let e = block_on(resolver.resolve_handle(&handle)).unwrap_err();
    let signing_in = crate::atmosphere::oauth_error(jacquard_oauth::resolver::ResolverError::from(e).into());
    let signing_in = signing_in.to_string();
    assert!(signing_in.starts_with("no Atmosphere account has the handle nobody.test: DNS has no"), "{signing_in}");
    assert!(signing_in.ends_with("(https://bsky.social for a Bluesky account)"), "{signing_in}");
}

/// A TXT string, and the DID it names when it's a valid `did=` one.
fn txt() -> impl hegel::PrintableGenerator<(String, Option<String>)> {
    hegel::compose!(|tc| {
        let did: String = tc.draw(hegel::one_of!(
            gs::from_regex("did:plc:[a-z2-7]{24}").fullmatch(true),
            gs::from_regex("did:web:[a-z]{2,8}\\.[a-z]{2,5}").fullmatch(true)
        ));
        match tc.draw(gs::integers::<u8>().max_value(4)) {
            0 => (format!("did={did}"), Some(did)),
            1 => (did, None),
            2 => (format!("DID={did}"), None),
            3 => (format!("did={}", did.to_uppercase()), None),
            _ => (format!("v={}", tc.draw(gs::text().max_size(30))), None),
        }
    })
}

/// Whatever TXT records a handle has, it's found as the DID in the first valid `did=` string,
/// across records in the order DNS gives them, and not found without one.
#[hegel::test(test_cases = 100)]
fn prop_the_first_valid_did_in_dns_names_the_account(tc: TestCase) {
    let drawn: Vec<Vec<(String, Option<String>)>> =
        tc.draw(gs::vecs(gs::vecs(txt()).min_size(1).max_size(3)).max_size(3));
    let expected = drawn.iter().flatten().find_map(|(_, did)| did.clone());
    let records = Records::default();
    if !drawn.is_empty() {
        let strings = drawn.iter().map(|record| record.iter().map(|(s, _)| s.clone()).collect()).collect();
        records.lock().unwrap().insert("_atproto.dj.test".into(), strings);
    }
    let found = block_on(asking(records).dns_did("dj.test"));
    assert_eq!(found.ok().map(|did| did.as_str().to_string()), expected, "{drawn:?}");
}
