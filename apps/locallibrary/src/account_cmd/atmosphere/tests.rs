use locallibrary::progress::{CancelToken, NoProgress};

use super::*;

/// An account signed in as the client whose document is at `client_id`, keeping its session in a
/// file, that may publish the player's keys.
fn signed_in(client_id: &str) -> AccountInfo {
    serde_json::from_value(serde_json::json!({
        "did": "did:plc:abc",
        "handle": "dj.example.com",
        "pds": "https://pds.example",
        "auth_server": "https://pds.example",
        "scopes": atmosphere::player_scopes(),
        "signed_in_at": "2026-01-05T12:00:00Z",
        "sign_in_again_by": "2026-01-19T12:00:00Z",
        "access_expires_at": null,
        "client": { "kind": "hosted", "client_id": client_id },
        "storage": "file"
    }))
    .unwrap()
}

/// Signing in again is as the same account, named by its DID rather than a handle that may have
/// moved to another, with the same storage and client document, keeping what the session may do
/// now and asking for what's new once.
#[test]
fn signing_in_again_keeps_the_account_and_what_it_may_do() {
    let mut a = signed_in("https://example.com/client.json");
    let more = [atmosphere::KEYBINDS_SCOPE.to_string(), atmosphere::REPORT_SCOPE.to_string()];
    let req = again_request(&a, &more);
    assert_eq!(req.handle.as_deref(), Some("did:plc:abc"), "by its DID, not @dj.example.com");
    assert_eq!(req.client_id.as_deref(), Some("https://example.com/client.json"));
    assert_eq!(req.session_file, Some(true));
    let kept = atmosphere::kept_scopes(&a);
    assert!(kept.contains(&atmosphere::KEYBINDS_SCOPE.to_string()), "{kept:?}");
    assert_eq!(req.scopes, [kept, vec![atmosphere::REPORT_SCOPE.to_string()]].concat());

    // As locallibrary's own client, no document named; in the keychain, not a file.
    a.handle = None;
    a.client = Client::published();
    a.storage = Storage::Keychain;
    let req = again_request(&a, &[]);
    assert_eq!(req.handle.as_deref(), Some("did:plc:abc"));
    assert_eq!(req.client_id, None);
    assert_eq!(req.session_file, Some(false));
}

/// The terminal signs in again with that request: here as a client whose document is on this
/// computer, which signing in refuses before going online.
#[test]
fn signing_in_again_goes_by_the_accounts_client() {
    let dir = tempfile::tempdir().unwrap();
    let a = signed_in("https://localhost/c.json");
    let browser = BrowserArgs { no_browser: true, ..Default::default() };
    let out = Output { json: false, quiet: true, yes: false, pager: false };
    let progress = NoProgress;
    let ctx = Ctx::new(&progress, CancelToken::new());
    let e = sign_in_again(dir.path(), &a, &[], "testing", browser, out, &ctx).unwrap_err();
    assert!(e.to_string().contains("the client document at https://localhost/c.json can't be used"), "{e}");
}
