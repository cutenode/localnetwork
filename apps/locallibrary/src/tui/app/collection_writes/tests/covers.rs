//! A collection track's embedded cover saved into the collection as it plays.

use locallibrary::vault::prefs::{PREFS_FILE, VaultPrefs};
use loclib_rekordbox_db::masterdb::files::{Running, test_running};

use super::*;

/// The track `coverless` lists no cover for, by its id.
const COVERLESS: u32 = 205356547;

/// rekordbox's collection with [`COVERLESS`] and [`TRACK`] (which has a cover) found at files in
/// `dir` that embed a red cover, opened in the player, rekordbox's settings in `dir`.
fn opened(running: Running) -> (App, tempfile::TempDir, PathBuf) {
    let (mut app, dir) = blank(View::Library);
    let audio = |name: &str| {
        let audio = dir.path().join(name);
        std::fs::write(&audio, crate::tui::audio::tests::wav(8000, 800, 0)).unwrap();
        embed_cover(&audio, [200, 40, 90]);
        audio.display().to_string()
    };
    let f = loclib_rekordbox_db::test_util::coverless();
    f.exec(&format!(
        "UPDATE djmdContent SET FolderPath = '{}' WHERE ID = '{COVERLESS}';
         UPDATE djmdContent SET FolderPath = '{}' WHERE ID = '{TRACK}';",
        audio("Added.wav"),
        audio("Covered.wav"),
    ));
    let db = dir.path().join("rekordbox/master.db");
    std::fs::create_dir_all(db.parent().unwrap()).unwrap();
    std::fs::write(&db, f.plain()).unwrap();
    rekordbox_settings(dir.path(), Some(SYNC_OFF));
    // Once a process: a property's cases all run with the first one's.
    static FAKED: std::sync::Once = std::sync::Once::new();
    FAKED.call_once(|| test_running(running));
    app.collection_db = Some(db.clone());
    app.collection_writes.in_flight = true;
    app.handle_msg(Msg::Drives(Vec::new()));
    wait(&mut app, showing_collection);
    (app, dir, db)
}

/// Track `id` played, its files read as the player reads them.
fn play_read(app: &mut App, id: u32) {
    play(app, id);
    let track = app.now.as_ref().unwrap().track.clone();
    let info = track_info(&collection_root(), &track, None, None, &app.vault_root);
    app.handle_msg(Msg::TrackInfo(1, Box::new(info)));
}

/// What the player said last in its messages (in `:`).
fn logged(app: &App) -> &str {
    app.log.back().map_or("", |l| l.0.as_str())
}

/// The collection's track `id` as it's read now.
fn read(db: &Path, id: u32) -> locallibrary::Track {
    let c = loclib_rekordbox_db::masterdb::open(db, &key()).unwrap();
    c.library_from_root(&Default::default()).tracks.into_iter().find(|t| t.id == id).unwrap()
}

/// A track the collection lists no cover for gets its file's, in rekordbox's share folder, once:
/// a second play doesn't try again.
#[test]
fn a_collection_tracks_embedded_cover_is_saved_as_it_plays() {
    let (mut app, dir, db) = opened(Running::default());
    play_read(&mut app, COVERLESS);
    wait(&mut app, |a| !logged(a).is_empty());
    assert!(logged(&app).ends_with(": its file's cover saved in rekordbox's collection"), "{}", logged(&app));
    let saved = read(&db, COVERLESS).artwork_path.unwrap();
    assert!(saved.ends_with("/artwork.jpg"), "{saved}");
    let folder = dir.path().join("rekordbox/share/PIONEER/Artwork/uui/d-205356547");
    assert!(["artwork.jpg", "artwork_m.jpg", "artwork_s.jpg"].iter().all(|f| folder.join(f).is_file()));

    // Played again (the collection not yet read again), nothing's tried: with the app's channel
    // swapped for one only this play can send on, it ends once every job started has answered.
    let (tx, rx) = std::sync::mpsc::channel();
    let kept = std::mem::replace(&mut app.tx, tx);
    play_read(&mut app, COVERLESS);
    drop(std::mem::replace(&mut app.tx, kept));
    assert!(rx.iter().all(|m| !matches!(m, Msg::CoverSaved(..))), "tried once a run");
}

/// While rekordbox runs nothing's written, and the messages say why.
#[test]
fn refused_while_rekordbox_runs() {
    let (mut app, dir, db) = opened(Running { rekordbox: true, agent: false });
    let before = std::fs::read(&db).unwrap();
    play_read(&mut app, COVERLESS);
    wait(&mut app, |a| !logged(a).is_empty());
    let said = logged(&app);
    assert!(said.contains(": its file's cover wasn't saved in rekordbox's collection (rekordbox is open"), "{said}");
    assert!(said.contains("). It's tried again the next time the player starts."), "{said}");
    assert_eq!(std::fs::read(&db).unwrap(), before);
    assert!(!dir.path().join("rekordbox/share/PIONEER/Artwork").exists());
}

/// A track the collection lists a cover for is never touched, whatever its file embeds.
#[test]
fn a_track_with_a_cover_is_never_touched() {
    let (mut app, _dir, db) = opened(Running::default());
    play(&mut app, TRACK);
    let track = app.now.as_ref().unwrap().track.clone();
    let info = track_info(&collection_root(), &track, None, None, &app.vault_root);
    assert!(info.art.is_some() && info.cover.is_none(), "shown, not saved");
    let before = std::fs::read(&db).unwrap();
    app.handle_msg(Msg::TrackInfo(1, Box::new(info)));
    assert!(app.collection_writes.covers_tried.is_empty());
    assert_eq!(std::fs::read(&db).unwrap(), before);
}

/// The palette turns saving covers off and on in the vault, as `vault collection-covers` does;
/// off, a save has nothing to say.
#[test]
fn the_palette_turns_saving_covers_off() {
    let (mut app, _dir) = blank(View::Library);
    let prefs = |app: &App| VaultPrefs::load(&Vault::open_or_init(&app.vault_root).unwrap()).unwrap();
    for on in [false, true] {
        press(&mut app, ":");
        press(&mut app, covers_label(on));
        press(&mut app, "\n");
        wait(&mut app, |a| last_message(a) == covers_label(on));
        assert_eq!((prefs(&app).collection_covers, prefs(&app).saves_collection_covers()), (Some(on), on));
    }

    // A vault it can't keep the setting in says so.
    app.vault_root = app.vault_root.join("a file, not a folder");
    std::fs::write(&app.vault_root, b"").unwrap();
    app.use_collection_covers(false);
    wait(&mut app, |a| last_message(a).starts_with("couldn't keep that in the vault: "));

    let logged = app.log.len();
    app.handle_msg(Msg::CoverSaved("Added".into(), Ok(false)));
    assert_eq!(app.log.len(), logged);
}

/// Saving covers turned off or on from the palette, or a vault it can't read, then tracks played
/// in any order: a collection track with no cover gets its file's, tried once a run, unless it's
/// off; a track with a cover never; and the messages say what came of it.
#[hegel::test(test_cases = 6)]
fn prop_a_played_track_gets_its_files_cover_once_unless_its_off(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let (mut app, _dir, db) = opened(Running::default());
    let on = tc.draw(gs::optional(gs::booleans()));
    if let Some(on) = on {
        press(&mut app, ":");
        press(&mut app, covers_label(on));
        press(&mut app, "\n");
        wait(&mut app, |a| last_message(a) == covers_label(on));
    }
    let unreadable = tc.draw(gs::weighted_booleans(0.25));
    if unreadable {
        std::fs::write(Vault::open_or_init(&app.vault_root).unwrap().root().join(PREFS_FILE), b"{").unwrap();
        app.use_collection_covers(true);
        wait(&mut app, |a| last_message(a).starts_with("couldn't keep that in the vault: "));
    }
    let before = std::fs::read(&db).unwrap();
    let logged_before = app.log.len();

    // Each play with the app's channel swapped for one only it can send on, so every job it
    // started has answered once that channel ends.
    let plays = tc.draw(gs::vecs(gs::sampled_from(vec![COVERLESS, TRACK])).min_size(1).max_size(3));
    let mut tries = 0;
    for &id in &plays {
        let (tx, rx) = std::sync::mpsc::channel();
        let kept = std::mem::replace(&mut app.tx, tx);
        play_read(&mut app, id);
        drop(std::mem::replace(&mut app.tx, kept));
        for m in rx {
            tries += usize::from(matches!(m, Msg::CoverSaved(..)));
            app.handle_msg(m);
        }
    }

    let played = plays.contains(&COVERLESS);
    assert_eq!(tries, usize::from(played), "{plays:?}");
    let said: Vec<&str> = app.log.iter().skip(logged_before).map(|l| l.0.as_str()).collect();
    let saved = played && !unreadable && on != Some(false);
    let wanted = if played && unreadable {
        Some(": its file's cover wasn't saved in rekordbox's collection (")
    } else if saved {
        Some(": its file's cover saved in rekordbox's collection")
    } else {
        None
    };
    let covers: Vec<_> = said.iter().filter(|l| l.contains("its file's cover")).collect();
    assert_eq!(covers.len(), usize::from(wanted.is_some()), "{said:?}");
    assert!(covers.iter().all(|l| l.contains(wanted.unwrap_or_default())), "{said:?}");
    assert_eq!(read(&db, COVERLESS).artwork_path.is_some(), saved);
    if !saved {
        assert_eq!(std::fs::read(&db).unwrap(), before);
    }
}
