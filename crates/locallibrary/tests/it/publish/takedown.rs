//! Taking down the account's profile and My Settings (`api::own_unpublish_*`).

use locallibrary::api::{self, OwnRecord};
use locallibrary::atmosphere::lexicon::{PROFILE, SETTINGS};
use locallibrary::error::Reason;
use serde_json::json;

use super::{DELETE, DID, LATER, PUBLISHING, network_with_flags_off, sign_in};

const OWN: [(OwnRecord, &str, &str); 2] =
    [(OwnRecord::Profile, PROFILE, "profile.unpublish"), (OwnRecord::Settings, SETTINGS, "settings.unpublish")];

/// Each comes down from its `self` key, with publishing off. Signed out nothing can be, a session
/// that may not delete it deletes nothing, and once it's gone the data server says it had none.
#[test]
fn the_profile_and_my_settings_are_taken_down() {
    let pds = network_with_flags_off();
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().join("vault");
    for (record, _, _) in OWN {
        let signed_out = api::own_unpublish_plan(&root, record).unwrap();
        assert!(signed_out.account.is_none() && signed_out.noop, "{record:?}");
        assert_eq!(api::own_unpublish_apply(&root, record).unwrap_err().code(), "account", "{record:?}");
    }

    let writes =
        format!("atproto repo:{PROFILE}?action=create&action=update repo:{SETTINGS}?action=create&action=update");
    sign_in(&root, &pds.url, &writes, LATER, Some("refresh-1"));
    for (record, collection, _) in OWN {
        pds.put(DID, collection, "self", json!({ "$type": collection }));
        let plan = api::own_unpublish_plan(&root, record).unwrap();
        assert_eq!(plan.uri, Some(format!("at://{DID}/{collection}/self")));
        assert!(plan.current.is_some() && plan.destructive, "{record:?}");
        assert_eq!(plan.missing_scope, Some(format!("repo:{collection}?action=delete")));
        let err = api::own_unpublish_apply(&root, record).unwrap_err();
        assert_eq!(err.reason(), Some(Reason::MissingScope), "{err}");
        assert!(pds.record(DID, collection, "self").is_some(), "nothing deleted without the scope");
    }
    assert!(pds.calls(DELETE).is_empty());

    sign_in(&root, &pds.url, PUBLISHING, LATER, Some("refresh-1"));
    for (record, collection, operation) in OWN {
        let plan = api::own_unpublish_plan(&root, record).unwrap();
        assert_eq!(plan.operation, operation);
        let line = format!("take down {}, published as {DID} (at://{DID}/{collection}/self)", record.what());
        assert_eq!(plan.summary, [line]);
        let taken = api::own_unpublish_apply(&root, record).unwrap();
        assert_eq!((taken.uri, taken.deleted), (format!("at://{DID}/{collection}/self"), true));
        assert!(pds.record(DID, collection, "self").is_none());
        assert!(!api::own_unpublish_apply(&root, record).unwrap().deleted, "nothing left to take down");
    }
}
