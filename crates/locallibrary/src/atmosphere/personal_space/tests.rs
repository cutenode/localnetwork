use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use hegel::TestCase;
use hegel::generators as gs;
use indexmap::IndexMap;
use serde_json::{Value, json};

use super::*;
use crate::atmosphere::publish_scopes;
use crate::atmosphere::tests::mock_pds::{MockPds, SPACE_BODY_LIMIT, Writes, allowed};
use crate::atmosphere::tests::save_session;
use crate::error::Reason;

const DID: &str = "did:plc:abc";

fn signed_in(pds: &MockPds) -> tempfile::TempDir {
    signed_in_as(pds, DID)
}

fn signed_in_as(pds: &MockPds, did: &str) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    crate::vault::Vault::open_or_init(dir.path()).unwrap();
    pds.set_account(did, "dj.example.com");
    save_session(dir.path(), did, &pds.url, &allowed(&publish_scopes()).join(" "));
    dir
}

fn set(rkey: &str, text: &str) -> Write {
    let record = json!({ "$type": lexicon::DRAFT, "set": text });
    Write::Create { collection: lexicon::DRAFT, rkey: rkey.into(), record }
}

#[test]
fn the_space_is_made_once_under_the_djs_own_did_with_a_personal_policy() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    assert_eq!(uri(DID), "at:space/did:plc:abc/computer.localnetwork.space.personal/self");
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::Ready);
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::Ready);
    let spaces = pds.spaces();
    assert_eq!(spaces.keys().collect::<Vec<_>>(), [&uri(DID)]);
    assert_eq!(spaces[&uri(DID)], json!({ "$type": "com.atproto.personalspace.policy" }));
    assert_eq!(pds.calls("com.atproto.space.createSpace").len(), 1, "the second time it's there");

    // Made by another computer between the look and the making: it's there all the same.
    let other = MockPds::start();
    let dir = signed_in(&other);
    other.set_space_answer("getSpace", Some((400, json!({ "error": "SpaceNotFound" }))));
    other.put_space_record(&uri(DID), DID, lexicon::DRAFT, "x", None);
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::Ready);
    assert_eq!(other.calls("com.atproto.space.createSpace").len(), 1, "it tried to make it");
}

/// Whether the space is there, isn't possible on this server, or couldn't be found out, by how
/// the server answers looking for it and making it.
#[test]
fn how_the_server_answers_says_whether_the_space_can_be_there() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    let answer = |method: &str, status: u16, body: Value| pds.set_space_answer(method, Some((status, body)));
    let not_found = json!({ "error": "NotFound", "message": "no such method" });
    let failing = json!({ "error": "InternalServerError" });
    let invalid = json!({ "error": "InvalidRequest", "message": "not today" });

    // Looking for it: a server routing the method nowhere has no spaces, whether it says so with
    // a 404 or in an XRPC answer; the rest is an error.
    answer("getSpace", 404, not_found.clone());
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::NoSpaces);
    answer("getSpace", 400, json!({ "error": "XRPCNotSupported" }));
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::NoSpaces);
    answer("getSpace", 500, failing.clone());
    assert!(ensure(dir.path(), DID).is_err());
    answer("getSpace", 400, invalid.clone());
    let err = ensure(dir.path(), DID).unwrap_err().to_string();
    assert!(err.ends_with("(InvalidRequest: not today)"), "{err}");
    answer("getSpace", 400, json!("not an XRPC answer"));
    assert!(ensure(dir.path(), DID).is_err());

    // Making it, once it isn't there: the same.
    answer("getSpace", 400, json!({ "error": "SpaceNotFound" }));
    answer("createSpace", 501, json!({ "error": "MethodNotImplemented" }));
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::NoSpaces);
    answer("createSpace", 404, not_found);
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::NoSpaces);
    answer("createSpace", 400, json!({ "error": "MethodNotImplemented" }));
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::NoSpaces);
    answer("createSpace", 500, failing);
    assert!(ensure(dir.path(), DID).is_err());
    answer("createSpace", 400, invalid);
    let err = ensure(dir.path(), DID).unwrap_err().to_string();
    assert!(err.ends_with("(InvalidRequest: not today)"), "{err}");
    assert!(pds.spaces().is_empty(), "nothing was made");
    pds.set_space_answer("createSpace", None);
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::Ready);
    assert_eq!(pds.spaces().keys().collect::<Vec<_>>(), [&uri(DID)]);
}

/// A write in someone else's space on a server without spaces says the server can't, naming it;
/// a server failing otherwise is an error of its own.
#[test]
fn sharing_on_a_server_without_spaces_names_the_server() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kperformer";
    pds.set_spaces(false);
    let err = delete_in(dir.path(), DID, backstage, lexicon::SET_DRAFT, "3kaaaaaaaaaaa").unwrap_err().to_string();
    let host = pds.url.trim_start_matches("http://");
    assert!(err.contains(&format!("{host} doesn't support spaces yet, so this can't be shared")), "{err}");

    pds.set_spaces(true);
    pds.set_space_answer("deleteRecord", Some((500, json!({ "error": "InternalServerError" }))));
    let err = delete_in(dir.path(), DID, backstage, lexicon::SET_DRAFT, "3kaaaaaaaaaaa").unwrap_err().to_string();
    assert!(!err.contains("doesn't support spaces"), "{err}");
}

/// A session refused a write in a backstage is asked to sign in again allowing publishing, whose
/// permission set grants it: a repo scope can't.
#[test]
fn a_refused_share_asks_to_sign_in_again_allowing_publishing() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kperformer";
    pds.set_writes(Writes::RefuseScope);
    let err = delete_in(dir.path(), DID, backstage, lexicon::SET_DRAFT, "3kaaaaaaaaaaa").unwrap_err();
    assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
    let said = err.to_string();
    assert!(said.contains("doesn't allow locallibrary to share sets with your managers"), "{said}");
    assert!(said.ends_with("sign in again, allowing publishing"), "{said}");
}

#[test]
fn a_server_without_spaces_is_said_and_isnt_an_error() {
    let pds = MockPds::start();
    pds.set_spaces(false);
    let dir = signed_in(&pds);
    assert_eq!(ensure(dir.path(), DID).unwrap(), Host::NoSpaces);
    assert!(pds.spaces().is_empty());
    // How servers without the methods answer them.
    assert!(unknown_method(501, "MethodNotImplemented"));
    assert!(unknown_method(404, "NotFound"));
    assert!(unknown_method(400, "XRPCNotSupported"));
    assert!(!unknown_method(400, "SpaceNotFound"));
    assert!(!unknown_method(404, "SpaceNotFound"));
    assert!(!unknown_method(400, "InvalidRequest"));
}

#[test]
fn records_are_written_in_batches_and_listed_page_by_page() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    ensure(dir.path(), DID).unwrap();
    let writes: Vec<Write> = (0..250).map(|i| set(&format!("3k{i:03}aaaaaaaa"), &format!("{{\"n\":{i}}}"))).collect();
    apply(dir.path(), DID, &writes).unwrap();
    let mut sent: Vec<usize> = pds
        .calls("com.atproto.space.applyWrites")
        .iter()
        .map(|c| c.json()["writes"].as_array().unwrap().len())
        .collect();
    sent.dedup();
    assert_eq!(sent, [200, 50], "200 at a time");
    let listed = list(dir.path(), DID, lexicon::DRAFT).unwrap();
    assert_eq!(listed.len(), 250);
    assert_eq!(listed["3k007aaaaaaaa"]["set"], "{\"n\":7}");
    let pages = pds.calls("com.atproto.space.listRecords");
    assert!(pages.iter().all(|p| p.query["limit"] == "100"), "100 a page");
    assert_eq!(pages.iter().filter(|p| p.query.contains_key("cursor")).count(), 2, "three pages");
    assert!(list(dir.path(), DID, lexicon::PREFERENCES).unwrap().is_empty());

    let update = Write::Update {
        collection: lexicon::DRAFT,
        rkey: "3k007aaaaaaaa".into(),
        record: json!({ "$type": lexicon::DRAFT, "set": "{}" }),
    };
    let delete = Write::Delete { collection: lexicon::DRAFT, rkey: "3k008aaaaaaaa".into() };
    apply(dir.path(), DID, &[update, delete]).unwrap();
    let records = pds.space_records(&uri(DID), DID, lexicon::DRAFT);
    assert_eq!((records.len(), &records["3k007aaaaaaaa"]["set"]), (249, &json!("{}")));
    apply(dir.path(), DID, &[]).unwrap();
}

/// Big records go in as many requests as the data server takes, none over its limit (the mock
/// refuses a bigger body, 413, as the alpha does), and a record too big for a request of its own
/// is refused before anything is sent.
#[test]
fn records_go_in_requests_no_bigger_than_the_server_takes() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    ensure(dir.path(), DID).unwrap();
    // Quotes, which JSON escapes again in a request: each takes four bytes there.
    let big = |n: usize| json!({ "notes": "\"".repeat(n) }).to_string();
    let writes: Vec<Write> = (0..30).map(|i| set(&format!("3k{i:03}aaaaaaaa"), &big(40_000))).collect();
    apply(dir.path(), DID, &writes).unwrap();
    let calls = pds.calls("com.atproto.space.applyWrites");
    assert!(calls.iter().all(|c| c.body.len() <= SPACE_BODY_LIMIT), "every request fits");
    // A request sent again with the server's nonce is the same request.
    let mut bodies: Vec<&[u8]> = calls.iter().map(|c| c.body.as_slice()).collect();
    bodies.dedup();
    assert!(bodies.len() > 1, "{} requests", bodies.len());
    let writes_in = |body: &[u8]| serde_json::from_slice::<Value>(body).unwrap()["writes"].as_array().unwrap().len();
    assert_eq!(bodies.iter().map(|b| writes_in(b)).sum::<usize>(), 30, "each once");
    assert_eq!(pds.space_records(&uri(DID), DID, lexicon::DRAFT).len(), 30);

    let alone = set("3kbigaaaaaaaa", &big(250_000));
    let err = apply(dir.path(), DID, &[set("3kfirstaaaaaa", "{}"), alone]).unwrap_err();
    assert!(err.to_string().contains("more than one request to your data server takes (1000000)"), "{err}");
    assert_eq!(pds.calls("com.atproto.space.applyWrites").len(), calls.len(), "nothing sent");
}

#[test]
fn a_record_that_doesnt_fit_its_lexicon_isnt_sent() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    let wrong = Write::Create {
        collection: lexicon::DRAFT,
        rkey: "3kaaaaaaaaaaa".into(),
        record: json!({ "$type": lexicon::DRAFT, "set": { "not": "text" } }),
    };
    assert_eq!(apply(dir.path(), DID, &[wrong]).unwrap_err().code(), "invalid");
    assert!(pds.calls("com.atproto.space.applyWrites").is_empty());
}

#[test]
fn a_refused_write_says_how_to_go_on() {
    let pds = MockPds::start();
    let dir = signed_in(&pds);
    ensure(dir.path(), DID).unwrap();
    pds.set_writes(Writes::RefuseScope);
    let err = apply(dir.path(), DID, &[set("3kaaaaaaaaaaa", "{}")]).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
    assert!(err.to_string().contains("doesn't allow locallibrary to keep records in your personal space"), "{err}");
    assert!(err.to_string().contains("sign in again, allowing publishing"), "{err}");

    // An answer of the method's own, as the server explained it.
    pds.set_writes(Writes::Accept);
    apply(dir.path(), DID, &[set("3kaaaaaaaaaaa", "{}")]).unwrap();
    let err = apply(dir.path(), DID, &[set("3kaaaaaaaaaaa", "{}")]).unwrap_err();
    assert!(err.to_string().ends_with("refused to keep records in your personal space (RecordAlreadyExists)"), "{err}");

    // Another account signed in since: nothing is read or written for this one.
    let err = list(dir.path(), "did:plc:other", lexicon::DRAFT).unwrap_err();
    assert_eq!(err.reason(), Some(Reason::Changed), "{err}");
}

/// A performer space's URI names its backstage, under the same account and key, as the website
/// keys a DJ's. Anything else (another scheme, space type or shape, a record's at:// URI, no DID,
/// no key) is refused, quoting what it was given.
#[hegel::test(test_cases = 300)]
fn prop_a_performer_space_names_its_backstage_or_is_refused(tc: TestCase) {
    let did: String = tc.draw(gs::from_regex("did:(plc|web):[a-z0-9.]{1,24}").fullmatch(true));
    let skey: String = tc.draw(gs::from_regex("[a-z0-9]{0,13}").fullmatch(true));
    let shape = tc.draw(gs::sampled_from(vec!["performer", "at", "no did", "other type", "longer", "shorter"]));
    let padding: String = tc.draw(gs::from_regex("[ \t\n]{0,2}").fullmatch(true));
    let performer = lexicon::PERFORMER_SPACE;
    let given = match shape {
        "performer" => format!("at:space/{did}/{performer}/{skey}"),
        "at" => format!("at://{did}/{performer}/{skey}"),
        "no did" => format!("at:space/{}/{performer}/{skey}", did.trim_start_matches("did:")),
        "other type" => format!("at:space/{did}/{}/{skey}", lexicon::BACKSTAGE),
        "longer" => format!("at:space/{did}/{performer}/{skey}/more"),
        _ => format!("at:space/{did}/{skey}"),
    };
    let given = format!("{padding}{given}{padding}");
    match backstage(&given) {
        Ok(space) => {
            assert!(shape == "performer" && !skey.is_empty(), "{given:?} gave {space}");
            assert_eq!(space, format!("at:space/{did}/computer.localnetwork.space.backstage/{skey}"));
        }
        Err(e) => {
            assert!(shape != "performer" || skey.is_empty(), "{given:?}: {e}");
            assert_eq!(e.code(), "invalid");
            assert!(e.to_string().contains(&format!("{given:?} isn't a performer space's URI")), "{e}");
        }
    }
}

/// The account that holds every DJ's backstage.
const ROOT: &str = "did:plc:root";

/// One mock data server for all of a property's cases (a server per case would leave a thread
/// behind each), answering as one with spaces until the case says otherwise.
fn shared_pds(pds: &'static OnceLock<MockPds>) -> &'static MockPds {
    let pds = pds.get_or_init(MockPds::start);
    pds.set_writes(Writes::Accept);
    pds.set_spaces(true);
    for method in ["getSpace", "createSpace", "listRecords", "applyWrites", "putRecord", "deleteRecord"] {
        pds.set_space_answer(method, None);
    }
    pds
}

/// A DJ no case has used yet, signed in on `pds`, so their space and records start out empty.
fn new_dj(pds: &MockPds) -> (tempfile::TempDir, String) {
    static CASES: AtomicUsize = AtomicUsize::new(0);
    let did = format!("did:plc:case{}", CASES.fetch_add(1, Ordering::SeqCst));
    (signed_in_as(pds, &did), did)
}

/// How the server answers a space method: `None` is the mock doing it, or a status and the
/// XRPC error the answer names (`None`: an answer that isn't XRPC).
type Said = Option<(u16, Option<&'static str>)>;

fn script(pds: &MockPds, method: &str, said: Said) {
    let body = |name: Option<&str>| match name {
        Some(error) => json!({ "error": error, "message": "not today" }),
        None => json!("not an XRPC answer"),
    };
    pds.set_space_answer(method, said.map(|(status, name)| (status, body(name))));
}

/// What looking for the space, or making it, comes to.
#[derive(Debug, Clone, PartialEq)]
enum Outcome {
    Ready,
    /// Not there yet, so it's made next.
    Missing,
    NoSpaces,
    /// An error ending with what the server said, in brackets.
    Refused(String),
    /// An error, from an answer that isn't XRPC.
    Unreadable,
}

/// What a server's answer to looking for the space (`making` false) or making it says.
fn outcome((status, name): (u16, Option<&str>), making: bool) -> Outcome {
    // What a data server without spaces says, whatever the status.
    let no_method = |e: &str| ["MethodNotImplemented", "XRPCNotSupported"].contains(&e);
    match (status, name) {
        (200, _) => Outcome::Ready,
        (400, Some("SpaceNotFound")) if !making => Outcome::Missing,
        // Another computer made it first.
        (400, Some("SpaceAlreadyExists")) if making => Outcome::Ready,
        (400, None) => Outcome::Unreadable,
        // A method routed nowhere: a 404 or 501 that isn't about the space.
        (404 | 501, None) => Outcome::NoSpaces,
        (404 | 501, Some(e)) if e != "SpaceNotFound" => Outcome::NoSpaces,
        (_, Some(e)) if no_method(e) => Outcome::NoSpaces,
        (_, Some(e)) => Outcome::Refused(format!("({e}: not today)")),
        (_, None) => Outcome::Refused(format!("({status})")),
    }
}

/// Looking for the space, then making it when it isn't there, ends as the server's answers
/// say: there (made only when it wasn't found), a server without spaces, or an error saying
/// what the server said.
#[hegel::test(test_cases = 100)]
#[hegel::explicit_test_case(made = false, get = None::<(u16, Option<&'static str>)>, create = None::<(u16, Option<&'static str>)>)]
#[hegel::explicit_test_case(made = true, get = None::<(u16, Option<&'static str>)>, create = None::<(u16, Option<&'static str>)>)]
#[hegel::explicit_test_case(made = true, get = Some((400u16, Some("SpaceNotFound"))), create = None::<(u16, Option<&'static str>)>)]
#[hegel::explicit_test_case(made = false, get = Some((400u16, Some("SpaceNotFound"))), create = Some((400u16, Some("SpaceAlreadyExists"))))]
#[hegel::explicit_test_case(made = false, get = Some((501u16, Some("MethodNotImplemented"))), create = None::<(u16, Option<&'static str>)>)]
#[hegel::explicit_test_case(made = false, get = None::<(u16, Option<&'static str>)>, create = Some((500u16, None::<&'static str>)))]
fn prop_the_space_is_there_after_ensure_as_the_server_says(tc: TestCase) {
    static PDS: OnceLock<MockPds> = OnceLock::new();
    let pds = shared_pds(&PDS);
    let answer = || {
        let names = vec![
            "SpaceNotFound",
            "SpaceAlreadyExists",
            "MethodNotImplemented",
            "XRPCNotSupported",
            "InvalidRequest",
            "NotFound",
        ];
        gs::optional(gs::tuples!(
            gs::sampled_from(vec![200u16, 400, 404, 500, 501]),
            gs::optional(gs::sampled_from(names))
        ))
    };
    let made: bool = tc.draw(gs::booleans());
    let get: Said = tc.draw(answer());
    let create: Said = tc.draw(answer());
    let (dir, did) = new_dj(pds);
    if made {
        pds.put_space_record(&uri(&did), &did, lexicon::DRAFT, "x", None);
    }
    script(pds, "getSpace", get);
    script(pds, "createSpace", create);
    let creates = pds.calls("com.atproto.space.createSpace").len();

    let looked = get.map_or(if made { Outcome::Ready } else { Outcome::Missing }, |g| outcome(g, false));
    let expected = match &looked {
        Outcome::Missing => create.map_or(Outcome::Ready, |c| outcome(c, true)),
        o => o.clone(),
    };
    let host = pds.url.trim_start_matches("http://");
    match (ensure(dir.path(), &did), &expected) {
        (Ok(Host::Ready), Outcome::Ready) | (Ok(Host::NoSpaces), Outcome::NoSpaces) | (Err(_), Outcome::Unreadable) => {
        }
        (Err(e), Outcome::Refused(why)) => {
            assert_eq!(e.reason(), None, "{e}");
            assert!(
                e.to_string().ends_with(&format!("{host} refused to keep records in your personal space {why}")),
                "{e}"
            );
        }
        (got, _) => panic!("{got:?}, expected {expected:?}"),
    }
    let tried = pds.calls("com.atproto.space.createSpace").len() - creates;
    assert_eq!(tried, usize::from(looked == Outcome::Missing), "made only when it wasn't found");
    let there = made || (looked == Outcome::Missing && create.is_none());
    let policy = json!({ "$type": "com.atproto.personalspace.policy" });
    assert_eq!(pds.spaces().get(&uri(&did)), there.then_some(&policy));
}

/// A record of `collection`, one of the personal space's, holding `text`.
fn record(collection: &'static str, text: &str) -> Value {
    let field = match collection {
        lexicon::DRAFT => "set",
        lexicon::PREFERENCES => "values",
        lexicon::HISTORY => "history",
        lexicon::SPACE_PLAYLIST => "playlist",
        _ => "prep",
    };
    let mut record = json!({ "$type": collection });
    record[field] = text.into();
    record
}

/// Writes to the personal space land as given, in order, in requests no bigger than the data
/// server takes and each as full as it can be, and list back page by page. A record that
/// doesn't fit its Lexicon or is too big for any request stops them before anything is sent,
/// and a server refusing them leaves the space as it was, saying why.
#[hegel::test(test_cases = 20)]
#[hegel::explicit_test_case(smalls = 230usize, bigs = vec![60_000usize, 120_000, 90_000], kinds = vec![lexicon::DRAFT], server = "accepts", trouble = None::<&'static str>, edits = vec!["update", "delete", "update"])]
#[hegel::explicit_test_case(smalls = 3usize, bigs = Vec::<usize>::new(), kinds = vec![lexicon::HISTORY, lexicon::PREP], server = "accepts", trouble = Some("too big"), edits = Vec::<&'static str>::new())]
fn prop_writes_land_in_requests_the_server_takes_and_list_back(tc: TestCase) {
    static PDS: OnceLock<MockPds> = OnceLock::new();
    let pds = shared_pds(&PDS);
    let smalls: usize = tc.draw(gs::integers::<usize>().max_value(230));
    let bigs: Vec<usize> = tc.draw(gs::vecs(gs::integers::<usize>().min_value(50_000).max_value(120_000)).max_size(4));
    let kinds: Vec<&'static str> = tc.draw(gs::subsequences(lexicon::PERSONAL_SPACE_COLLECTIONS.to_vec()).min_size(1));
    let server = tc.draw(gs::sampled_from(vec!["accepts", "refuses scope", "refuses writes", "fails lists"]));
    let trouble: Option<&'static str> = tc.draw(gs::optional(gs::sampled_from(vec!["doesn't fit", "too big"])));
    let edits: Vec<&'static str> = tc.draw(gs::vecs(gs::sampled_from(vec!["update", "delete"])).max_size(10));
    let (dir, did) = new_dj(pds);
    let root = dir.path();
    assert_eq!(ensure(root, &did).unwrap(), Host::Ready);

    let kind = |i: usize| kinds[i % kinds.len()];
    // Quotes, which JSON escapes again in a request: each takes four bytes there.
    let big = |n: usize| json!({ "notes": "\"".repeat(n) }).to_string();
    // One big record a record type at most, so a page of a listing stays under what an answer
    // may be (`net::MAX_BODY`).
    let bigs = bigs.iter().zip(lexicon::PERSONAL_SPACE_COLLECTIONS).map(|(&n, c)| (c, big(n)));
    let smalls = (0..smalls).map(|i| (kind(i), format!("{{\"n\":{i}}}")));
    let mut writes: Vec<Write> = bigs
        .chain(smalls)
        .enumerate()
        .map(|(i, (c, text))| Write::Create {
            collection: c,
            rkey: format!("3k{i:05}aaaaaa"),
            record: record(c, &text),
        })
        .collect();
    match trouble {
        Some("doesn't fit") => {
            // A number where its Lexicon wants text.
            let mut wrong = record(kind(0), "");
            for (_, v) in wrong.as_object_mut().unwrap().iter_mut().filter(|(k, _)| *k != "$type") {
                *v = json!(7);
            }
            writes.push(Write::Create { collection: kind(0), rkey: "3kwrongaaaaaa".into(), record: wrong });
        }
        Some(_) => writes.push(Write::Create {
            collection: kind(0),
            rkey: "3kbigaaaaaaaa".into(),
            record: record(kind(0), &big(250_000)),
        }),
        None => {}
    }
    match server {
        "refuses scope" => pds.set_writes(Writes::RefuseScope),
        "refuses writes" => script(pds, "applyWrites", Some((400, Some("InvalidRequest")))),
        "fails lists" => script(pds, "listRecords", Some((400, Some("InvalidRequest")))),
        _ => {}
    }
    let result = apply(root, &did, &writes);

    let sent: Vec<(usize, Value)> = pds
        .calls("com.atproto.space.applyWrites")
        .iter()
        .map(|c| (c.body.len(), c.json()))
        .filter(|(_, body)| body["repo"] == did.as_str())
        .collect();
    let stored = |c: &str| pds.space_records(&uri(&did), &did, c);
    let landed = trouble.is_none() && matches!(server, "accepts" | "fails lists");
    match (trouble, server) {
        (Some("doesn't fit"), _) => assert_eq!(result.unwrap_err().code(), "invalid"),
        (Some(_), _) => {
            let err = result.unwrap_err().to_string();
            let short = lexicon::short_name(kind(0));
            assert!(err.starts_with(&format!("the {short} record 3kbigaaaaaaaa is ")), "{err}");
            assert!(err.ends_with("more than one request to your data server takes (1000000)"), "{err}");
        }
        (None, "refuses scope") if !writes.is_empty() => {
            let err = result.unwrap_err();
            assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
            assert!(
                err.to_string().contains("doesn't allow locallibrary to keep records in your personal space"),
                "{err}"
            );
        }
        (None, "refuses writes") if !writes.is_empty() => {
            let err = result.unwrap_err().to_string();
            assert!(
                err.ends_with("refused to keep records in your personal space (InvalidRequest: not today)"),
                "{err}"
            );
        }
        (None, _) => result.unwrap(),
    }
    if trouble.is_some() || writes.is_empty() {
        assert!(sent.is_empty(), "nothing sent");
    }
    if !landed {
        for c in lexicon::PERSONAL_SPACE_COLLECTIONS {
            assert!(stored(c).is_empty(), "nothing kept");
        }
        return;
    }

    // Each request once (one sent again with the server's nonce is the same request).
    let mut requests = sent;
    requests.dedup();
    let writes_in = |body: &Value| body["writes"].as_array().unwrap().clone();
    let in_requests: Vec<Value> = requests.iter().flat_map(|(_, body)| writes_in(body)).collect();
    assert_eq!(in_requests, writes.iter().map(Write::json).collect::<Vec<_>>(), "each once, in order");
    for (len, body) in &requests {
        assert!(*len <= BODY_BYTES && writes_in(body).len() <= BATCH, "{len} bytes, {} writes", writes_in(body).len());
    }
    // A request is as full as it can be: it's at the most writes, or the next request's first
    // write wouldn't have fit (counting a comma before every write, the first too).
    for pair in requests.windows(2) {
        let ((len, body), (_, next)) = (&pair[0], &pair[1]);
        let first = serde_json::to_vec(&next["writes"][0]).unwrap().len();
        assert!(writes_in(body).len() == BATCH || len + first + 2 > BODY_BYTES, "{len} + {first} would fit");
    }

    let mut model: IndexMap<(&str, String), Value> =
        writes.iter().map(|w| ((w.collection(), w.rkey().to_string()), w.json()["value"].clone())).collect();
    let check = |model: &IndexMap<(&str, String), Value>| {
        for c in lexicon::PERSONAL_SPACE_COLLECTIONS {
            let expected: IndexMap<String, Value> =
                model.iter().filter(|((mc, _), _)| *mc == c).map(|((_, r), v)| (r.clone(), v.clone())).collect();
            assert_eq!(stored(c), expected, "{c}");
            match server {
                "fails lists" => {
                    let err = list(root, &did, c).unwrap_err().to_string();
                    assert!(err.ends_with("(InvalidRequest: not today)"), "{err}");
                }
                _ => assert_eq!(list(root, &did, c).unwrap(), expected, "{c}"),
            }
        }
    };
    check(&model);
    if server != "accepts" {
        return;
    }

    let changes: Vec<Write> = edits
        .iter()
        .zip(&writes)
        .map(|(edit, w)| {
            let (collection, rkey) = (w.collection(), w.rkey().to_string());
            match *edit {
                "update" => Write::Update { collection, rkey, record: record(collection, "{}") },
                _ => Write::Delete { collection, rkey },
            }
        })
        .collect();
    apply(root, &did, &changes).unwrap();
    for w in &changes {
        let key = (w.collection(), w.rkey().to_string());
        match w {
            Write::Update { record, .. } => drop(model.insert(key, record.clone())),
            _ => drop(model.shift_remove(&key)),
        }
    }
    check(&model);
}

/// Sets shared in a backstage land in the DJ's own repo there as the puts and deletes say,
/// each replacing or removing what was there. A record that doesn't fit its Lexicon isn't
/// sent, and a server without spaces, refusing the session, or failing says so and leaves
/// the records as they were.
#[hegel::test(test_cases = 60)]
#[hegel::explicit_test_case(skey = "3kperformeraa".to_string(), server = "accepts", wrong = true, steps = vec![(true, "3kaaaaaaaaaaa", "warm-up"), (true, "3kaaaaaaaaaaa", ""), (true, "3kbbbbbbbbbbb", ""), (false, "3kaaaaaaaaaaa", ""), (false, "3kccccccccccc", "")])]
fn prop_sets_shared_in_a_backstage_land_as_put_and_deleted(tc: TestCase) {
    static PDS: OnceLock<MockPds> = OnceLock::new();
    let pds = shared_pds(&PDS);
    let skey: String = tc.draw(gs::from_regex("[a-z2-7]{13}").fullmatch(true));
    let server =
        tc.draw(gs::sampled_from(vec!["accepts", "has no spaces", "refuses scope", "refuses writes", "fails"]));
    let wrong: bool = tc.draw(gs::booleans());
    let steps: Vec<(bool, &'static str, &'static str)> = tc.draw(
        gs::vecs(gs::tuples!(
            gs::booleans(),
            gs::sampled_from(vec!["3kaaaaaaaaaaa", "3kbbbbbbbbbbb", "3kccccccccccc"]),
            gs::sampled_from(vec!["", "warm-up", "ends on a ballad"])
        ))
        .max_size(8),
    );
    let (dir, did) = new_dj(pds);
    let root = dir.path();
    let space = backstage(&format!("at:space/{ROOT}/{}/{skey}", lexicon::PERFORMER_SPACE)).unwrap();
    // The root account holds the backstage, which the DJ is a member of.
    pds.put_space_record(&space, ROOT, lexicon::SET_DRAFT, "x", None);
    let shared = |notes: &str| {
        let set = json!({ "$type": lexicon::SET, "date": "2026-10-03", "tracks": [], "createdAt": "2026-10-04T09:30:00.000Z" });
        json!({ "$type": lexicon::SET_DRAFT, "set": set, "sharedAt": "2026-10-04T09:30:00.000Z", "notes": notes })
    };
    let puts = || pds.calls("com.atproto.space.putRecord").len();
    if wrong {
        let before = puts();
        let long = shared(&"x".repeat(10_001));
        let err = put_in(root, &did, &space, lexicon::SET_DRAFT, "3kaaaaaaaaaaa", &long).unwrap_err();
        assert_eq!(err.code(), "invalid", "{err}");
        assert_eq!(puts(), before, "nothing sent");
    }
    let refused = |status: u16, error: &'static str| {
        script(pds, "putRecord", Some((status, Some(error))));
        script(pds, "deleteRecord", Some((status, Some(error))));
    };
    match server {
        "has no spaces" => pds.set_spaces(false),
        "refuses scope" => pds.set_writes(Writes::RefuseScope),
        "refuses writes" => refused(400, "InvalidRequest"),
        "fails" => refused(500, "InternalServerError"),
        _ => {}
    }
    let host = pds.url.trim_start_matches("http://");
    let mut model = IndexMap::new();
    for (put, rkey, notes) in steps {
        let done = match put {
            true => put_in(root, &did, &space, lexicon::SET_DRAFT, rkey, &shared(notes)),
            false => delete_in(root, &did, &space, lexicon::SET_DRAFT, rkey),
        };
        let said = || done.as_ref().unwrap_err().to_string();
        match server {
            "accepts" => {
                done.as_ref().unwrap();
                match put {
                    true => drop(model.insert(rkey.to_string(), shared(notes))),
                    false => drop(model.shift_remove(rkey)),
                }
            }
            "has no spaces" => {
                let says = format!("{host} doesn't support spaces yet, so this can't be shared from your account");
                assert!(said().contains(&says), "{}", said());
            }
            "refuses scope" => {
                assert_eq!(done.as_ref().unwrap_err().reason(), Some(Reason::MissingScope), "{}", said());
                assert!(said().contains("doesn't allow locallibrary to share sets with your managers"), "{}", said());
            }
            "refuses writes" => {
                let says = format!("{host} refused to share sets with your managers (InvalidRequest: not today)");
                assert!(said().ends_with(&says), "{}", said());
            }
            _ => {
                let says = format!("{host} refused to share sets with your managers (InternalServerError: not today)");
                assert!(said().ends_with(&says), "{}", said());
            }
        }
        assert_eq!(pds.space_records(&space, &did, lexicon::SET_DRAFT), model);
    }
}
