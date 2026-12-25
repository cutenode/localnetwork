use locallibrary::query::SortField;

use super::super::app::collection_root;
use super::super::browse::Category;
use super::*;

#[test]
fn round_trips_beside_the_vault_until_there_is_one() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    let saved = Saved {
        root: Some("/Volumes/KEYCHAIN".into()),
        node: Some(SavedNode::Group { category: Category::Key, key: "8A".into() }),
        view: Some("Mixes".into()),
        sort: Some(SortKey { field: SortField::Bpm, descending: true }),
        volume: Some(0.6),
        vis: Some("deck".into()),
        details: true,
        shuffle: true,
        repeat: Some("all".into()),
        queue: Some(SavedQueue {
            root: "/Volumes/KEYCHAIN".into(),
            tracks: vec!["/Contents/a.mp3".into()],
            at_ms: 61_000,
            ..Default::default()
        }),
        ..Default::default()
    };
    save(&vault, &saved);
    assert!(!vault.exists(), "the vault's folder isn't made by the player");
    assert!(dir.path().join("vault-player").join(FILE).is_file());
    assert_eq!(load(&vault).as_ref(), Some(&saved));

    // Once there's a vault, the state lives in it (the copy beside it is only read until then).
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::write(vault.join("vault.json"), "{}").unwrap();
    assert_eq!(load(&vault).as_ref(), Some(&saved));
    let newer = Saved { volume: Some(0.2), ..saved.clone() };
    save(&vault, &newer);
    assert_eq!(load(&vault).as_ref(), Some(&newer));
    assert!(vault.join(FILE).is_file());
    std::fs::write(vault.join(FILE), "not json").unwrap();
    assert_eq!(load(&vault), None);

    // Never on the drive that was open.
    let drive = dir.path().join("drive");
    let on_drive = drive.join("vault");
    save(&on_drive, &Saved { root: Some(drive.clone()), ..Default::default() });
    assert!(!drive.exists());
    // Nor when the vault's path reaches the drive through a link (as macOS's /var is
    // /private/var): the drive's root comes resolved.
    #[cfg(unix)]
    {
        std::fs::create_dir_all(&drive).unwrap();
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(&drive, &link).unwrap();
        save(&link.join("vault"), &Saved { root: Some(drive.canonicalize().unwrap()), ..Default::default() });
        assert_eq!(std::fs::read_dir(&drive).unwrap().count(), 0);
    }
}

/// rekordbox's collection opens as a drive at `/`: the state is still saved while it's open (it
/// once never was, so the queue came back as it had been before the collection was opened).
#[test]
fn saves_while_the_collection_is_open() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::write(vault.join("vault.json"), "{}").unwrap();
    let saved = Saved { root: Some(collection_root()), volume: Some(0.3), ..Default::default() };
    save(&vault, &saved);
    assert_eq!(load(&vault).as_ref(), Some(&saved));
}

/// Only the collection's root is let through: a drive opened at its own root, as Windows opens
/// one at `E:\` (which has no parent), still keeps the state off it.
#[test]
fn a_drive_opened_at_its_root_is_kept_off() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::write(vault.join("vault.json"), "{}").unwrap();
    // The temp folder's own drive root (`C:\`). Elsewhere the only root is the collection's, so
    // the drive is the folder just under it instead.
    #[cfg(windows)]
    let drive = dir.path().ancestors().last().unwrap();
    #[cfg(not(windows))]
    let drive = dir.path().ancestors().filter(|a| a.parent().is_some()).last().unwrap();
    save(&vault, &Saved { root: Some(drive.into()), volume: Some(0.3), ..Default::default() });
    assert!(!vault.join(FILE).exists(), "saved inside {}", drive.display());
}

/// Whatever's saved reads back the same, beside the vault before there is one and in it
/// after; and nothing is saved inside the drive that was open.
#[hegel::test(test_cases = 40)]
fn prop_what_is_saved_reads_back(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    if tc.draw(gs::booleans()) {
        locallibrary::Vault::open_or_init(&vault).unwrap();
    }
    let word = || tc.draw(gs::text().alphabet("ab/ é").max_size(6));
    let maybe = |s: String| tc.draw(gs::booleans()).then_some(s);
    let saved = Saved {
        root: maybe(word()).map(|w| dir.path().join(format!("drives/d{w}"))),
        view: maybe(word()),
        sort: tc.draw(gs::booleans()).then(|| SortKey {
            field: match tc.draw(gs::booleans()) {
                true => SortField::Bpm,
                false => SortField::Field(locallibrary::query::FieldName::new("sound.bpm")),
            },
            descending: tc.draw(gs::booleans()),
        }),
        field_columns: (0..tc.draw(gs::integers::<usize>().max_value(2))).map(|i| format!("sound.f{i}")).collect(),
        search_all: tc.draw(gs::booleans()),
        volume: tc.draw(gs::optional(gs::integers::<u8>().max_value(150))).map(|v| v as f32 / 100.0),
        vis: maybe(word()),
        details: tc.draw(gs::booleans()),
        repeat: maybe(word()),
        quantize: tc.draw(gs::optional(gs::booleans())),
        output: maybe(word()),
        mixes: (0..tc.draw(gs::integers::<usize>().max_value(3))).map(|_| word().into()).collect(),
        queue: tc.draw(gs::booleans()).then(|| SavedQueue {
            root: word().into(),
            tracks: (0..tc.draw(gs::integers::<usize>().max_value(3))).map(|_| word()).collect(),
            pos: tc.draw(gs::integers::<usize>().max_value(3)),
            at_ms: tc.draw(gs::integers::<u64>()),
            ..Default::default()
        }),
        ..Default::default()
    };
    save(&vault, &saved);
    assert_eq!(load(&vault).as_ref(), Some(&saved));
    // Saved from a vault inside the drive that was open: not written there.
    let drive = dir.path().join("drive");
    save(&drive.join("vault"), &Saved { root: Some(drive.clone()), ..saved });
    assert!(!drive.exists());
}

/// A vault at the top of the disk has no folder beside it to keep the player's state in: nothing
/// is saved there, and the next run starts fresh.
#[hegel::test(test_cases = 20)]
fn prop_a_vault_with_nothing_beside_it_keeps_nothing(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let root = std::path::Path::new("/");
    let saved = Saved {
        volume: Some(tc.draw(gs::sampled_from(&[0.2f32, 1.0][..]))),
        shuffle: tc.draw(gs::booleans()),
        ..Default::default()
    };
    save(root, &saved);
    assert!(!root.join(FILE).exists());
    assert_eq!(load(root), Some(Saved::default()));
}

/// `saved` with only its preferences, the part `settings export` takes. Every field of [`Saved`]
/// is named here, as a preference or as where the player was, so a new one doesn't build until
/// it's one or the other (a preference also goes in `locallibrary::settings::transfer::PlayerPrefs`,
/// or the test below fails).
fn preferences_of(saved: &Saved) -> Saved {
    let Saved {
        // Where it was: never exported.
        root: _,
        node: _,
        view: _,
        volume: _,
        details: _,
        queue_panel: _,
        deck_layout: _,
        output: _,
        mixes: _,
        mix_folders: _,
        queue_picks: _,
        queue_playing: _,
        queue_at_ms: _,
        queue: _,
        play: _,
        intro_seen: _,
        // The user's preferences.
        sort,
        search_all,
        vis,
        ratings,
        tags_column,
        field_columns,
        theme,
        color,
        icons,
        shuffle,
        repeat,
        quantize,
        single,
        auto_cue,
        fill,
        notation,
        key_palette,
        bands,
        end_warning,
        art,
        art_halfblocks,
        hints,
        help_hint,
        recent_commands,
    } = saved.clone();
    Saved {
        sort,
        search_all,
        vis,
        ratings,
        tags_column,
        field_columns,
        theme,
        color,
        icons,
        shuffle,
        repeat,
        quantize,
        single,
        auto_cue,
        fill,
        notation,
        key_palette,
        bands,
        end_warning,
        art,
        art_halfblocks,
        hints,
        help_hint,
        recent_commands,
        ..Default::default()
    }
}

/// The player's preferences go out with `settings export` and come back in another vault's
/// player; where it was (the drive, the list, the queue, its panels, the volume, the output)
/// never goes out.
#[hegel::test(test_cases = 30)]
fn prop_its_preferences_go_to_another_vault_and_where_it_was_stays(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::api;
    let dir = tempfile::tempdir().unwrap();
    let (here, there) = (dir.path().join("here"), dir.path().join("there"));
    let vault = locallibrary::Vault::open_or_init(&here).unwrap();
    let maybe = |s: &str| tc.draw(gs::booleans()).then(|| s.to_string());
    let on = || tc.draw(gs::booleans());
    let saved = Saved {
        root: Some(dir.path().join("drives/USB")),
        node: Some(SavedNode::Group { category: Category::Key, key: "8A".into() }),
        view: Some("Mixes".into()),
        sort: on().then_some(SortKey { field: SortField::Bpm, descending: on() }),
        search_all: on(),
        volume: Some(0.4),
        vis: maybe("deck"),
        details: true,
        queue_panel: true,
        ratings: on(),
        tags_column: on(),
        field_columns: (0..tc.draw(gs::integers::<usize>().max_value(2))).map(|i| format!("sound.f{i}")).collect(),
        theme: maybe("themes.night"),
        color: maybe("16"),
        icons: maybe("ascii"),
        shuffle: on(),
        repeat: maybe("one"),
        quantize: tc.draw(gs::optional(gs::booleans())),
        output: Some("Speakers".into()),
        single: on(),
        auto_cue: on(),
        deck_layout: true,
        notation: maybe("open-key"),
        key_palette: maybe("tritanopia"),
        bands: maybe("rgb"),
        end_warning: tc.draw(gs::optional(gs::integers::<u16>().max_value(60))),
        hints: maybe("compact"),
        help_hint: tc.draw(gs::optional(gs::booleans())),
        recent_commands: on().then(|| "shuffle on or off".to_string()).into_iter().collect(),
        intro_seen: Some("0.1.0".into()),
        art: tc.draw(gs::optional(gs::booleans())),
        art_halfblocks: on(),
        mixes: vec!["/m/a.wav".into()],
        mix_folders: vec!["/m".into()],
        queue_picks: vec![SavedQueuePick {
            root: "/Volumes/USB".into(),
            drive: "USB".into(),
            track: Default::default(),
            played: true,
            filled: false,
        }],
        queue_playing: Some(SavedQueuePick {
            root: "/Volumes/USB".into(),
            drive: "USB".into(),
            track: Default::default(),
            played: true,
            filled: false,
        }),
        queue_at_ms: 15_000,
        fill: on(),
        queue: Some(SavedQueue { root: "/Volumes/USB".into(), tracks: vec!["/a.mp3".into()], ..Default::default() }),
        play: Some(SavedPlay { file: "/a.mp3".into(), started: chrono::DateTime::UNIX_EPOCH }),
    };
    save(&here, &saved);
    let doc = api::settings_export(&vault).unwrap();
    // Every field where it was is set, so each is one `preferences_of` leaves out.
    let (all, kept) = (serde_json::to_value(&saved).unwrap(), serde_json::to_value(preferences_of(&saved)).unwrap());
    let session: Vec<&String> =
        all.as_object().unwrap().keys().filter(|k| all[k.as_str()] != kept[k.as_str()]).collect();
    assert_eq!(session.len(), 16, "{session:?}");
    assert!(session.iter().all(|k| !doc.player.contains_key(k.as_str())), "{:?}", doc.player);
    let file = dir.path().join("settings.json");
    std::fs::write(&file, serde_json::to_vec(&doc).unwrap()).unwrap();
    let other = locallibrary::Vault::open_or_init(&there).unwrap();
    api::settings_import_file(&other, &api::ImportSettingsFile { file, replace: false }).unwrap();
    assert_eq!(load(&there), Some(preferences_of(&saved)));
}

/// What's kept in a file that can't be read right now isn't saved over: `load` said the defaults
/// for it, and those aren't what the file holds.
#[cfg(unix)]
#[hegel::test(test_cases = 10)]
fn prop_a_state_file_that_cant_be_read_is_left_alone(tc: hegel::TestCase) {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("vault");
    std::fs::create_dir_all(&vault).unwrap();
    std::fs::write(vault.join("vault.json"), "{}").unwrap();
    let file = vault.join(FILE);
    let volume = tc.draw(hegel::generators::integers::<u8>().min_value(1).max_value(100));
    let kept = Saved { volume: Some(f32::from(volume) / 100.0), ..Default::default() };
    save(&vault, &kept);
    let mode = |bits: u32| std::fs::set_permissions(&file, std::fs::Permissions::from_mode(bits)).unwrap();
    mode(0o000);
    // Root reads anything.
    if std::fs::read(&file).is_ok() {
        return mode(0o644);
    }
    assert_eq!(load(&vault), None);
    save(&vault, &Saved::default());
    mode(0o644);
    assert_eq!(load(&vault).as_ref(), Some(&kept));
}

/// The queue's fields answer only to their own names: what development builds wrote before the
/// queue was called that (`tags`, `tag_list`) is left out, not read as the queue.
#[test]
fn the_queues_old_names_are_not_read() {
    let old: Saved =
        serde_json::from_str(r#"{"tags": true, "tag_list": [{"root": "/Volumes/A", "path": "/Contents/a.mp3"}]}"#)
            .unwrap();
    assert!(!old.queue_panel);
    assert!(old.queue_picks.is_empty());
    let new: Saved = serde_json::from_str(r#"{"queue_panel": true}"#).unwrap();
    assert!(new.queue_panel);
}
