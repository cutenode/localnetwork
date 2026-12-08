use serde_json::{Value, json};

use super::*;
use crate::atmosphere::publish_scopes;
use crate::atmosphere::tests::mock_pds::{MockPds, SPACE_BODY_LIMIT, Writes, allowed};
use crate::atmosphere::tests::save_session;
use crate::error::Reason;

const DID: &str = "did:plc:abc";

fn signed_in(pds: &MockPds) -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    crate::store::Store::open_or_init(dir.path()).unwrap();
    pds.set_account(DID, "dj.example.com");
    save_session(dir.path(), DID, &pds.url, &allowed(&publish_scopes()).join(" "));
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
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kproject";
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
    let backstage = "at:space/did:plc:root/computer.localnetwork.space.backstage/3kproject";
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
