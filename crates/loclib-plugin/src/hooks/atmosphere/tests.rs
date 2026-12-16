use super::*;

/// A manifest contributes `atmosphere` exactly when it asks to write a record type; reading the
/// library alone doesn't.
#[test]
fn writing_records_is_what_contributes_the_feature() {
    let with = |caps: &[&str]| {
        let caps: Vec<_> =
            caps.iter().map(|c| serde_json::json!({ "capability": c, "reason": "It needs it." })).collect();
        let m = serde_json::json!({ "id": "demo", "name": "Demo", "version": "0.1.0", "protocol": "^0.3", "capabilities": caps });
        Manifest::parse(&m.to_string()).unwrap()
    };
    assert!((FEATURE.contributed)(&with(&["library:read", "atmosphere:write:fm.plyr.track"])));
    assert!(!(FEATURE.contributed)(&with(&["library:read"])));
}
