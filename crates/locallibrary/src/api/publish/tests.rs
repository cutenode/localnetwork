use super::*;

#[test]
fn publishing_needs_settings_and_importing_needs_someone() {
    let dir = tempfile::tempdir().unwrap();
    crate::testing::flags_answered(dir.path(), &[crate::flags::keys::ATMOSPHERE_PUBLISHING]);
    let err = settings_publish_plan(dir.path()).unwrap_err();
    assert!(err.to_string().contains("settings profile is empty"), "{err}");
    let err = settings_import_published_plan(dir.path(), &ImportPublishedSettings::default()).unwrap_err();
    assert_eq!(err.code(), "account");
    let written: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
    assert_eq!(written, [crate::flags::CACHE_FILE], "nothing written but the flags answer");

    // Signed out, a plan shows the record without an account to write it to. A vault starts in an
    // empty folder: the answer goes back once there is one.
    std::fs::remove_file(dir.path().join(crate::flags::CACHE_FILE)).unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    crate::testing::flags_answered(dir.path(), &[crate::flags::keys::ATMOSPHERE_PUBLISHING]);
    let mut profile = vault.settings_profile().unwrap();
    profile.set(None, "quantize", "off").unwrap();
    vault.save_settings_profile(&profile).unwrap();
    let plan = settings_publish_plan(dir.path()).unwrap();
    assert!(plan.account.is_none() && plan.uri.is_none() && plan.current.is_none());
    assert_eq!(plan.record["player"]["quantize"], "off");
    let err = settings_publish_apply(dir.path()).unwrap_err();
    assert!(err.to_string().contains("not signed in"), "{err}");
}
