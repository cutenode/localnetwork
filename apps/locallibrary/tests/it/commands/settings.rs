//! `settings`: the settings profile listed and set, compared with a drive, and written to it.

use crate::support::{Env, line};

/// The settings profile: listed, set, compared with a drive and written to it.
#[test]
fn settings_are_listed_compared_and_written() {
    let env = Env::new();
    env.demo("A");
    env.ok(&["--yes", "drive", "adopt", "A", "--name", "Main"]);
    let schema = env.ok(&["settings", "schema"]);
    assert!(schema.starts_with("Player\n") && schema.contains("\nDisplay\n"), "{schema}");
    assert!(line(&schema, "quantize ").contains("off | on"), "{schema}");
    assert!(schema.ends_with("Defaults underlined. Set with `locallibrary settings set KEY=VALUE`.\n"));
    assert!(env.ok(&["settings"]).starts_with("The profile is empty: drives keep whatever settings they have."));

    let set = env.ok(&["--yes", "settings", "set", "quantize=off", "lcd_brightness=5"]);
    assert!(set.contains("✓ quantize = off for all drives\n✓ lcd_brightness = 5 for all drives"), "{set}");
    env.ok(&["--yes", "settings", "set", "--drive", "Main", "sync=on"]);
    let profile = env.ok(&["settings"]);
    assert!(profile.starts_with("All drives\n  lcd_brightness               5\n  quantize                     off\n"));
    assert!(line(&profile, "Main ").starts_with("Main ") && profile.ends_with("  sync                         on\n"));

    let show = env.ok(&["settings", "Main"]);
    assert!(show.contains("  quantize                     on → off\n"), "{show}");
    assert!(show.contains("  sync                         off → on (drive override)"), "{show}");
    assert!(show.contains("3 setting(s) differ; `locallibrary settings apply` fixes them"), "{show}");
    let plan = env.ok(&["settings", "apply", "Main", "--dry-run"]);
    assert!(plan.starts_with("✓ Main: would update 3 setting(s)\n    lcd_brightness               3 → 5\n"), "{plan}");
    let done = env.ok(&["--yes", "settings", "apply", "Main"]);
    assert!(done.contains("✓ Main: updated 3 setting(s)"), "{done}");
    assert!(env.ok(&["settings", "show", "Main"]).ends_with("✓ matches the profile\n"));
    assert_eq!(env.ok(&["settings", "apply", "Main"]).trim(), "✓ Main: already matches");

    let unset = env.ok(&["--yes", "settings", "unset", "sync", "--drive", "Main"]);
    assert!(!unset.contains("sync    "), "{unset}");
    let import = env.ok(&["settings", "import", "Main", "--dry-run"]);
    assert!(import.contains("    auto_cue                     (not set) → on"), "{import}");
    assert!(env.ok(&["--yes", "settings", "import", "Main"]).contains("✓ imported "));
    assert!(env.ok(&["settings", "import", "Main"]).contains("the profile has those values already"));

    // A settings file the drive doesn't have is made only when asked.
    std::fs::remove_file(env.volumes.join("A/PIONEER/DEVSETTING.DAT")).unwrap();
    assert!(env.ok(&["settings", "show", "Main"]).contains("\n  DEVSETTING.DAT missing\n"));
    let plan = env.ok(&["settings", "apply", "Main", "--create-missing", "--dry-run"]);
    assert!(plan.ends_with("    would create DEVSETTING.DAT from the profile\n"), "{plan}");
    let done = env.ok(&["--yes", "settings", "apply", "Main", "--create-missing"]);
    assert!(done.ends_with("    created DEVSETTING.DAT from the profile\n"), "{done}");
}

/// `vault copy-on-write` is off until it's turned on, and says so; a pull's summary says it
/// copied from the drive. Turned on, it goes out with the vault's settings.
#[test]
fn copy_on_write_is_off_until_turned_on() {
    let env = Env::ascii();
    let drive = env.demo("Demo");
    assert_eq!(env.ok(&["vault", "copy-on-write"]).trim(), "pull copies what it stores from the drive");
    let pulled = env.ok(&["pull", crate::support::path(&drive)]);
    assert!(pulled.contains(", copied from the drive), "), "{pulled}");
    let on = env.ok(&["vault", "copy-on-write", "on"]);
    assert_eq!(on.trim(), "v pull makes copy-on-write copies of rekordbox's collection where it can");
    assert_eq!(env.json(&["vault", "copy-on-write"])["copy_on_write"], true);
    assert_eq!(env.json(&["settings", "export"])["vault"], serde_json::json!({ "copy_on_write": true }));
    env.ok(&["vault", "copy-on-write", "off"]);
    assert_eq!(env.json(&["vault", "copy-on-write"])["copy_on_write"], false);
    assert!(env.json(&["settings", "export"])["vault"].get("copy_on_write").is_none());
    assert!(env.fails(2, &["vault", "copy-on-write", "maybe"]).contains("not `on` or `off`"));
}

/// `vault collection-covers off` says in text that the player stops saving covers, every run,
/// whatever the property below happens to draw.
#[test]
fn collection_covers_turned_off_say_so() {
    let env = Env::ascii();
    let off = "the player doesn't save files' covers in rekordbox's collection";
    assert_eq!(env.ok(&["vault", "collection-covers", "off"]).trim(), format!("v {off}"));
    assert_eq!(env.ok(&["vault", "collection-covers"]).trim(), off);
}

/// `vault collection-covers`, in any run of showing it and turning it on and off, in text or JSON:
/// on until it's turned off, it says which, and a setting goes out with the vault's settings.
#[hegel::test(test_cases = 3)]
fn prop_collection_covers_are_saved_until_turned_off(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let env = Env::ascii();
    let said = |on: bool| match on {
        true => "the player saves a file's cover in rekordbox's collection when it lists none",
        false => "the player doesn't save files' covers in rekordbox's collection",
    };
    let mut on = None;
    for set in tc.draw(gs::vecs(gs::optional(gs::booleans())).min_size(1).max_size(4)) {
        let mut args = vec!["vault", "collection-covers"];
        args.extend(set.map(|s| if s { "on" } else { "off" }));
        on = set.or(on);
        let shown = on != Some(false);
        match tc.draw(gs::booleans()) {
            true if set.is_some() => assert_eq!(env.json(&args)["report"]["collection_covers"], shown),
            true => assert_eq!(env.json(&args)["collection_covers"], shown),
            false if set.is_some() => assert_eq!(env.ok(&args).trim(), format!("v {}", said(shown))),
            false => assert_eq!(env.ok(&args).trim(), said(shown)),
        }
    }
    let exported = env.json(&["settings", "export"])["vault"].clone();
    let wanted = match on {
        Some(on) => serde_json::json!({ "collection_covers": on }),
        None => serde_json::json!({}),
    };
    assert_eq!(exported, wanted);
}
