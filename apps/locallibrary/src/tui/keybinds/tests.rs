#[cfg(feature = "account")]
use std::time::Instant;

#[cfg(feature = "account")]
use locallibrary::error::Reason;

use hegel::generators as gs;
use locallibrary::keybinds::{self, Keybinds};
use ratatui::crossterm::event::{KeyCode, KeyModifiers, MouseEventKind};
use serde_json::json;

use super::*;
use crate::tui::app::testing::{
    LEFT, app_on, app_with, key, last_message, library, mouse, plugged, plugins_once, press, wait,
};
#[cfg(feature = "account")]
use crate::tui::app::testing::{publishing_on, signed_in};
use crate::tui::app::{Focus, View};
use crate::tui::keymap::{Modifiers, Scope};

#[cfg(feature = "account")]
use crate::{mock_pds, session};

fn binds(pairs: &[(&str, &[&str])]) -> Keybinds {
    let mut out = Keybinds::default();
    for (id, keys) in pairs {
        out.keys.insert(id.to_string(), keys.iter().map(|k| k.to_string()).collect());
    }
    out
}

/// What `keybinds.json` holds now.
fn kept(app: &App) -> Keybinds {
    keybinds::load(&app.vault_root).unwrap()
}

/// The Keys screen, narrowed to `typed`, waiting for the key for the first row.
fn capturing(app: &mut App, typed: &str) {
    press(app, ":change the keys\n");
    assert!(app.keys.is_some(), "{}", last_message(app));
    press(app, typed);
    press(app, "\n");
    assert!(matches!(app.keys.as_ref().unwrap().stage, Stage::Capture { .. }), "{:?}", app.keys);
}

/// Picked on the Keys screen, the track's details go on `]`: it's kept in keybinds.json, `]`
/// shows and hides them, and `i` does nothing.
#[test]
fn remapped_through_the_screen_then_pressed() {
    let (mut app, _dir) = app_with(library());
    app.focus = Focus::Tracks;
    capturing(&mut app, "library.info");
    press(&mut app, "]");
    let Some(Stage::Answer(a)) = app.keys.as_ref().map(|k| &k.stage) else { panic!("{:?}", app.keys) };
    assert_eq!((a.act, a.key, &a.verdict), (Act::Details, K::Ch(']'), &Verdict::Save));
    press(&mut app, "\n\u{1b}");
    assert!(app.keys.is_none());
    assert_eq!(kept(&app).keys["library.info"], ["]"]);
    assert!(kept(&app).updated_at.is_some());
    let shown = app.show_details;
    press(&mut app, "]");
    assert_ne!(app.show_details, shown, "] does it");
    press(&mut app, "i");
    assert_ne!(app.show_details, shown, "i does nothing now");
}

/// Alt and a letter is kept as `alt-` and does the action. Where option types characters, the
/// character it sent is what's kept, never `alt-`.
#[test]
fn alt_keys_are_kept_as_the_terminal_sent_them() {
    let (mut app, _dir) = app_with(library());
    app.focus = Focus::Tracks;
    capturing(&mut app, "library.info");
    app.on_key(KeyEvent::new(KeyCode::Char('k'), KeyModifiers::ALT));
    press(&mut app, "\n\u{1b}");
    capturing(&mut app, "library.sort");
    press(&mut app, "˚\n\u{1b}");
    assert_eq!(
        (&kept(&app).keys["library.info"], &kept(&app).keys["library.sort"]),
        (&vec!["alt-k".into()], &vec!["˚".into()])
    );
    let shown = app.show_details;
    app.on_key(KeyEvent::new(KeyCode::Char('k'), KeyModifiers::ALT));
    assert_ne!(app.show_details, shown, "alt-k does it");
    press(&mut app, "k");
    assert_ne!(app.show_details, shown, "k alone doesn't");
}

/// A `mod-` key answers to cmd on a terminal that reports cmd, and to ctrl on one that doesn't,
/// named as it works there.
#[test]
fn a_mod_key_is_cmd_where_cmd_is_read_and_ctrl_elsewhere() {
    let (mut app, _dir) = app_with(library());
    app.focus = Focus::Tracks;
    keybinds::save(&app.vault_root, &binds(&[("library.info", &["mod-j"])])).unwrap();
    app.load_keybinds();
    let [ctrl_j, cmd_j] = [KeyModifiers::CONTROL, KeyModifiers::SUPER].map(|m| KeyEvent::new(KeyCode::Char('j'), m));
    for (cmd, does, doesnt, name) in [(false, ctrl_j, cmd_j, "ctrl-j"), (true, cmd_j, ctrl_j, "cmd-j")] {
        effective::hold(Modifiers { mac: true, cmd, option: false });
        assert_eq!(effective::current().keys(Act::Details).iter().map(K::name).collect::<Vec<_>>(), [name]);
        let shown = app.show_details;
        app.on_key(doesnt);
        assert_eq!(app.show_details, shown, "{doesnt:?} doesn't do it");
        app.on_key(does);
        assert_ne!(app.show_details, shown, "{name} does it");
    }
}

/// Where cmd is read, cmd and a letter is kept as `mod-`, but the terminal apps' own cmd shortcuts
/// are refused, saying why.
#[test]
fn cmd_keys_are_kept_as_mod_but_the_terminals_own_are_refused() {
    let (mut app, _dir) = app_with(library());
    effective::hold(Modifiers { mac: true, cmd: true, option: true });
    capturing(&mut app, "library.info");
    app.on_key(KeyEvent::new(KeyCode::Char('q'), KeyModifiers::SUPER));
    let Some(Stage::Answer(a)) = app.keys.as_ref().map(|k| &k.stage) else { panic!("{:?}", app.keys) };
    assert_eq!(a.verdict, Verdict::Refused("cmd-q quits the terminal".into()));
    press(&mut app, "\n");
    app.on_key(KeyEvent::new(KeyCode::Char('j'), KeyModifiers::SUPER));
    press(&mut app, "\n");
    assert_eq!(kept(&app).keys["library.info"], ["mod-j"]);
}

/// Esc goes back a step: from the answer to the list, from waiting for a key to the list, and
/// closes the screen from the list. A refused key waits for another on enter.
#[test]
fn esc_goes_back_a_step_and_a_refused_key_waits_for_another() {
    let (mut app, _dir) = app_with(library());
    capturing(&mut app, "library.info");
    press(&mut app, "?");
    let Some(Stage::Answer(a)) = app.keys.as_ref().map(|k| &k.stage) else { panic!("{:?}", app.keys) };
    assert_eq!(a.verdict, Verdict::Refused("? always opens the help".into()));
    press(&mut app, "\n");
    assert!(matches!(app.keys.as_ref().unwrap().stage, Stage::Capture { act: Act::Details }));
    press(&mut app, "\u{1b}");
    assert_eq!(app.keys.as_ref().map(|k| &k.stage), Some(&Stage::List));
    press(&mut app, "\u{1b}");
    assert!(app.keys.is_none() && !app.help, "closed, nothing else opened");
    assert_eq!(kept(&app), Keybinds::default(), "nothing kept");
}

/// Typing narrows the rows by name, id or key; the fixed keys are listed and can't be picked.
#[test]
fn the_rows_narrow_and_the_fixed_keys_stay_put() {
    let e = Effective::defaults();
    let all = rows(&e, &[], "", &Known::default());
    assert!(all.len() > 150, "{}", all.len());
    assert_eq!(
        all.iter().filter(|r| r.fixed).map(|r| r.keys.as_str()).collect::<Vec<_>>(),
        ["esc", "?", ":", "ctrl-c"]
    );
    let next = rows(&e, &[], "playback.next", &Known::default());
    assert_eq!(next.len(), 1);
    assert_eq!((next[0].name.as_str(), next[0].keys.as_str(), next[0].default.as_str()), ("next track", "n", "n"));
    let phrase = rows(&e, &[], "next phrase", &Known::default());
    assert_eq!(phrase[0].keys, ":", "by name, as the help says");
    let (mut app, _dir) = app_with(library());
    press(&mut app, ":change the keys\nctrl-c");
    app.keys.as_mut().unwrap().row = rows(&e, &[], "ctrl-c", &Known::default()).len() - 1;
    press(&mut app, "\n");
    assert_eq!(app.keys.as_ref().map(|k| &k.stage), Some(&Stage::List), "a fixed key can't change");
}

/// Its own key back puts an action as it came: nothing's kept for it.
#[test]
fn pressing_the_default_key_resets() {
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("library.info", &["]"])]));
    capturing(&mut app, "library.info");
    press(&mut app, "i");
    let Some(Stage::Answer(a)) = app.keys.as_ref().map(|k| &k.stage) else { panic!("{:?}", app.keys) };
    assert_eq!(a.verdict, Verdict::Reset);
    press(&mut app, "\n");
    assert!(kept(&app).keys.is_empty());
    assert!(!effective::current().changed(Act::Details));
}

/// Putting every key back asks first, listing what changes; yes leaves nothing kept, and the keys
/// in effect are the ones they came as, row for row.
#[test]
fn reset_all_asks_then_restores_the_defaults() {
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("library.info", &["]"]), ("player.jobs", &[])]));
    press(&mut app, ":all keys back to their defaults\n");
    let Some(Modal::Ask(question, _)) = &app.modal else { panic!("{}", last_message(&app)) };
    assert!(question.contains("the keys of 2 actions") && question.contains("] → i"), "{question}");
    press(&mut app, "y");
    assert!(kept(&app).keys.is_empty());
    let (now, came) = (effective::current(), Effective::defaults());
    let keys = |e: &Effective| {
        let own = e.rows().iter().filter(|r| !matches!(r.act, Act::Plugin(..)));
        own.map(|r| (r.act, r.keys.clone())).collect::<Vec<_>>()
    };
    assert_eq!(keys(&now), keys(&came));
}

/// Someone's keys show what they'd change, each marked; unmarking one and saying yes takes the
/// rest, with their DID for credit.
#[test]
fn importing_shows_the_differences_then_takes_the_marked() {
    let (mut app, _dir) = app_with(library());
    let theirs = binds(&[("playback.next", &["]"]), ("library.info", &["I"]), ("someday.thing", &["z"])]);
    app.preview_keys("Keys from @dj.example.com".into(), theirs, Some("did:plc:dj".into()), 0);
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no list") };
    assert_eq!(p.title, "Keys from @dj.example.com");
    let rows: Vec<(&str, &str)> = p.items.iter().map(|i| (i.label.as_str(), i.detail.as_str())).collect();
    assert_eq!(rows, [("show or hide the track's details", "i → I"), ("next track", "n → ]")]);
    assert_eq!(p.marks, Some(vec![true, true]));
    press(&mut app, " \n");
    let Some(Modal::Ask(question, _)) = &app.modal else { panic!("{}", last_message(&app)) };
    assert_eq!(question, "Change the keys of 1 action? next track");
    press(&mut app, "y");
    let now = kept(&app);
    assert_eq!(now.keys.keys().collect::<Vec<_>>(), ["playback.next"]);
    assert_eq!(now.from.as_deref(), Some("did:plc:dj"));
    assert_eq!(effective::current().keys(Act::Next), [K::Ch(']')]);
}

/// Taking a row whose key another holds, without that one's row, takes nothing and says which.
#[test]
fn an_import_that_would_double_a_key_says_which_row_to_take_too() {
    let (mut app, _dir) = app_with(library());
    app.preview_keys("Keys".into(), binds(&[("playback.next", &["m"]), ("library.mark", &["n"])]), None, 0);
    press(&mut app, " \n");
    assert!(app.modal.is_none());
    assert_eq!(last_message(&app), "playback.next: m is mark's already: mark that one's row too, or leave this one");
    assert!(kept(&app).keys.is_empty());
}

/// AZERTY: the views and the hot cues on the digit row's unshifted keys, after showing them.
#[test]
fn the_azerty_keys_go_on_the_digit_row() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, ":keys for an azerty keyboard\n");
    let Some(Modal::Pick(p)) = &app.modal else { panic!("{}", last_message(&app)) };
    assert_eq!(p.title, "Keys for an AZERTY keyboard");
    press(&mut app, "\ny");
    let e = effective::current();
    assert_eq!(e.problems, Vec::<String>::new());
    let pressed = |c: char| KeyEvent::new(KeyCode::Char(c), KeyModifiers::NONE);
    assert_eq!(
        keymap::lookup(&[Scope::Library, Scope::Global], &pressed('é')).map(|h| h.act),
        Some(Act::ShowView(View::Prepare))
    );
    assert_eq!(keymap::pad_of(&pressed('è')), Some(6));
    assert_eq!(keymap::lookup(&[Scope::Global], &pressed('2')), None, "the digits are free");
}

/// At the start, keybinds.json is read and put in effect, what it can't do said; one that can't
/// be read leaves the keys as they came and is never written over.
#[test]
fn the_keys_are_read_at_the_start_and_an_unreadable_file_kept() {
    let (mut app, _dir) = app_with(library());
    keybinds::save(&app.vault_root, &binds(&[("playback.next", &["]"]), ("playback.stop", &["mod-q"])])).unwrap();
    app.load_keybinds();
    assert_eq!(effective::current().keys(Act::Next), [K::Ch(']')]);
    assert_eq!(last_message(&app), "keybinds.json: playback.stop: cmd-q quits the terminal");

    let (mut app, _dir) = app_with(library());
    let file = locallibrary::vault::player_dir(&app.vault_root).unwrap().join(locallibrary::vault::KEYBINDS_FILE);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, "{ not json").unwrap();
    app.load_keybinds();
    assert!(app.keybinds_unreadable);
    assert!(last_message(&app).starts_with("the keys are as they came"), "{}", last_message(&app));
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ not json");
}

/// A key a plugin's settings kept for one of its commands moves to keybinds.json at the start,
/// and runs the command.
#[test]
fn a_plugins_key_moves_to_keybinds_json_and_runs_its_command() {
    plugins_once();
    let drive = plugged();
    let mut app = app_on(&drive.0);
    let vault = Vault::open_or_init(&app.vault_root).unwrap();
    let settings = app.vault_root.join("plugins/echo/settings.json");
    std::fs::create_dir_all(settings.parent().unwrap()).unwrap();
    std::fs::write(&settings, json!({ "keys.titles": "%" }).to_string()).unwrap();
    drop(vault);
    app.load_keybinds();
    assert_eq!(kept(&app).keys["plugin.echo.titles"], ["%"]);
    app.modal = None;
    press(&mut app, "%");
    wait(&mut app, |a| a.job.is_none());
    let Some(Modal::Report(r)) = &app.modal else { panic!("no panel: {}", last_message(&app)) };
    assert_eq!(r.title, app.drive_label(&drive.0));
}

/// Signed out, a change is kept here and nothing's due to be published.
#[test]
fn signed_out_nothing_is_published() {
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    assert_eq!(kept(&app).keys["playback.next"], ["]"]);
    assert!(app.publishing.due.is_none() && !app.publishing.running);
}

/// Signed in, a change is published once the changes settle, one publish at a time: a change
/// while one runs is published after it. What went wrong is kept to show.
#[cfg(feature = "account")]
#[test]
fn a_change_signed_in_publishes_once_settled() {
    let (mut app, _dir) = app_with(library());
    app.profile.account.info = Some(signed_in());
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    assert!(app.publishing.due.is_some_and(|at| at > Instant::now()));
    app.publish_keys();
    assert!(!app.publishing.running, "not settled yet");
    app.publishing.due = Some(Instant::now());
    app.publish_keys();
    assert!(app.publishing.running && app.publishing.due.is_none());
    app.set_keybinds(binds(&[("playback.next", &["["])]));
    app.publishing.due = Some(Instant::now());
    app.publish_keys();
    assert!(app.publishing.due.is_some(), "waits for the one running");
    wait(&mut app, |a| !a.publishing.running);
    assert!(app.publishing.error.is_some(), "no session here to publish with");
}

/// Signing in on another computer loads the keys the account published.
#[cfg(feature = "account")]
#[test]
fn signing_in_installs_the_published_keys() {
    let (mut app, _dir) = app_with(library());
    app.profile.account.info = Some(signed_in());
    let theirs = binds(&[("playback.next", &["]"])]);
    app.on_keys_event(KeysEvent::AfterSignIn(Ok(locallibrary::api::AfterSignIn::Loaded(theirs))));
    assert_eq!(effective::current().keys(Act::Next), [K::Ch(']')]);
    assert_eq!(last_message(&app), "loaded your keys from @dj.example.com");
}

/// Signing in while publishing isn't available yet says nothing and leaves the keys here as they are.
#[cfg(feature = "account")]
#[test]
fn signing_in_before_publishing_is_available_says_nothing() {
    let (mut app, _dir) = app_with(library());
    app.profile.account.info = Some(signed_in());
    let (said, keys) = (app.log.len(), app.keybinds.clone());
    app.on_keys_event(KeysEvent::AfterSignIn(Ok(locallibrary::api::AfterSignIn::Unavailable)));
    assert_eq!(app.log.len(), said, "{:?}", app.log.back());
    assert!(!app.publishing.published);
    assert_eq!(app.keybinds, keys);
}

/// A session from before the player published keys is told once to sign in again.
#[cfg(feature = "account")]
#[test]
fn a_session_without_the_scope_is_told_to_sign_in_again_once() {
    let (mut app, _dir) = app_with(library());
    for _ in 0..2 {
        app.publishing.running = true;
        app.on_keys_event(KeysEvent::Published(Err(("no scope".into(), Some(Reason::MissingScope)))));
    }
    let said = app.log.iter().filter(|(m, ..)| m == "sign in again to publish your keys").count();
    assert_eq!(said, 1);
    assert_eq!(app.publishing.error.as_deref(), Some("sign in again to publish your keys"));
}

/// The mouse on the Keys screen does what it does on the help: the wheel moves through the list,
/// and a click is esc, a step back while waiting for a key and closed from the list.
#[test]
fn the_wheel_moves_and_a_click_steps_back() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, ":change the keys\n");
    mouse(&mut app, MouseEventKind::ScrollDown, (10, 10));
    assert_eq!(app.keys.as_ref().map(|k| k.row), Some(3));
    mouse(&mut app, MouseEventKind::ScrollUp, (10, 10));
    assert_eq!(app.keys.as_ref().map(|k| k.row), Some(0));
    press(&mut app, "\n");
    mouse(&mut app, LEFT, (10, 10));
    assert_eq!(app.keys.as_ref().map(|k| &k.stage), Some(&Stage::List), "back to the list");
    mouse(&mut app, LEFT, (10, 10));
    assert!(app.keys.is_none(), "closed");
}

/// What's said of a key the player can't take while waiting for one.
const NOT_TAKEN: &str = "the player doesn't take that key";

/// Waiting for a key, one the player can't take (a key with no name, or alt and a key that isn't a
/// letter) is said, and it goes on waiting.
#[test]
fn a_key_the_player_cant_take_is_said_and_it_waits_on() {
    let (mut app, _dir) = app_with(library());
    capturing(&mut app, "library.info");
    key(&mut app, KeyCode::CapsLock);
    app.on_key(KeyEvent::new(KeyCode::Enter, KeyModifiers::ALT));
    assert_eq!(app.log.iter().filter(|(m, ..)| m == NOT_TAKEN).count(), 2);
    assert!(matches!(app.keys.as_ref().unwrap().stage, Stage::Capture { act: Act::Details }), "{:?}", app.keys);
}

/// While what a key would do shows, keys but enter and esc leave it be, and nothing's kept.
#[test]
fn other_keys_leave_the_answer_be() {
    let (mut app, _dir) = app_with(library());
    capturing(&mut app, "library.info");
    press(&mut app, "]");
    let shown = app.keys.clone();
    press(&mut app, "x");
    key(&mut app, KeyCode::Down);
    assert_eq!(app.keys, shown);
    assert_eq!(kept(&app), Keybinds::default());
}

/// A key changed where keybinds.json can't be written says it wasn't saved, and works till the
/// player quits.
#[test]
fn a_key_that_cant_be_saved_says_so_and_works_for_now() {
    let (mut app, _dir) = app_with(library());
    let file = locallibrary::vault::player_dir(&app.vault_root).unwrap().join(locallibrary::vault::KEYBINDS_FILE);
    // A folder where the file goes.
    std::fs::create_dir_all(&file).unwrap();
    capturing(&mut app, "library.info");
    press(&mut app, "]\n");
    assert!(last_message(&app).starts_with("the keys weren't saved: "), "{}", last_message(&app));
    assert_eq!(effective::current().keys(Act::Details), [K::Ch(']')]);
}

/// A plugin's setting that isn't a key stays out of keybinds.json, and the start says so; with
/// keybinds.json unreadable nothing moves, and that's said too.
#[test]
fn a_plugins_key_that_cant_move_is_said() {
    let plugin_settings = |app: &App, settings: serde_json::Value| {
        Vault::open_or_init(&app.vault_root).unwrap();
        let file = app.vault_root.join("plugins/gone/settings.json");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, settings.to_string()).unwrap();
    };
    let (mut app, _dir) = app_with(library());
    plugin_settings(&app, json!({ "keys.go": 5 }));
    app.load_keybinds();
    assert_eq!(last_message(&app), "a plugin's key wasn't moved to keybinds.json: plugin.gone.go: 5 isn't a key");
    assert!(kept(&app).keys.is_empty());

    let (mut app, _dir) = app_with(library());
    plugin_settings(&app, json!({ "keys.go": "%" }));
    let file = locallibrary::vault::player_dir(&app.vault_root).unwrap().join(locallibrary::vault::KEYBINDS_FILE);
    std::fs::write(&file, "{ not json").unwrap();
    app.load_keybinds();
    let said: Vec<&str> = app.log.iter().map(|(m, ..)| m.as_str()).collect();
    assert!(said.iter().any(|m| m.starts_with("plugins' keys weren't moved to keybinds.json: ")), "{said:?}");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ not json");
}

/// Putting the keys back when none has changed asks nothing, and says so.
#[test]
fn putting_the_keys_back_when_none_changed_says_so() {
    let (mut app, _dir) = app_with(library());
    press(&mut app, ":all keys back to their defaults\n");
    assert!(app.modal.is_none());
    assert_eq!(last_message(&app), "every key is as it came");
}

/// Someone's keys that are the ones here have nothing to show.
#[test]
fn importing_the_keys_you_have_says_so() {
    let (mut app, _dir) = app_with(library());
    let mine = binds(&[("playback.next", &["]"])]);
    app.set_keybinds(mine.clone());
    app.preview_keys("Keys".into(), mine, None, 0);
    assert!(app.modal.is_none());
    assert_eq!(last_message(&app), "those keys are the ones you have");
}

/// Taking a row where they have the key as it came puts that key back here.
#[test]
fn taking_a_row_they_left_as_it_came_puts_it_back() {
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["]"]), ("library.info", &["I"])]));
    app.preview_keys("Keys".into(), binds(&[("library.info", &["I"])]), None, 0);
    let Some(Modal::Pick(p)) = &app.modal else { panic!("{}", last_message(&app)) };
    let rows: Vec<(&str, &str)> = p.items.iter().map(|i| (i.label.as_str(), i.detail.as_str())).collect();
    assert_eq!(rows, [("next track", "] → n")]);
    press(&mut app, "\ny");
    assert_eq!(kept(&app).keys.keys().collect::<Vec<_>>(), ["library.info"]);
    assert_eq!(effective::current().keys(Act::Next), [K::Ch('n')]);
}

/// With every row unmarked, enter changes nothing and says so.
#[test]
fn taking_nothing_marked_changes_nothing() {
    let (mut app, _dir) = app_with(library());
    app.preview_keys("Keys".into(), binds(&[("playback.next", &["]"])]), None, 0);
    press(&mut app, " \n");
    assert_eq!(last_message(&app), "nothing marked: no key changed");
    assert!(app.modal.is_none());
    assert_eq!(kept(&app), Keybinds::default());
    assert_eq!(effective::current().keys(Act::Next), [K::Ch('n')]);
}

/// An action of a plugin that isn't loaded is called by its plugin and its name.
#[test]
fn a_plugin_not_loaded_names_its_action_plainly() {
    assert_eq!(title(Act::Plugin("gone", "go"), &[]), "gone: go");
}

/// Keybinds giving some of the actions a key each, no key twice, and none an action came with.
fn some_keys(tc: &hegel::TestCase) -> Keybinds {
    let acts = ids::bindable(&manifests());
    let free: Vec<String> = ('A'..='Z')
        .map(String::from)
        .chain((6..=12).map(|n| format!("f{n}")))
        .chain("begortyz".chars().map(|c| format!("ctrl-{c}")))
        .collect();
    let mut out = Keybinds::default();
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(4)) {
        let act = tc.draw(gs::sampled_from(acts.clone()));
        let key = tc.draw(gs::sampled_from(free.clone()));
        if out.keys.values().flatten().any(|k| *k == key) {
            continue;
        }
        out.keys.insert(ids::id(act).unwrap().into_owned(), vec![key]);
    }
    out
}

/// Whatever their keys and the ones here, taking every row of the import leaves the keys here
/// theirs, action for action, with nothing to say of the file; with none different there's
/// nothing to take.
#[hegel::test(test_cases = 30)]
fn prop_taking_every_row_of_an_import_gives_their_keys(tc: hegel::TestCase) {
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(some_keys(&tc));
    let theirs = some_keys(&tc);
    let plugins = manifests();
    let want = Effective::new(&theirs, &plugins);
    let mine = effective::current();
    let differ = ids::bindable(&plugins).into_iter().any(|a| own(&mine.keys(a)) != own(&want.keys(a)));
    app.preview_keys("Keys".into(), theirs, None, 0);
    if !differ {
        assert!(app.modal.is_none());
        assert_eq!(last_message(&app), "those keys are the ones you have");
        return;
    }
    // Asked with the yes key as it is here, which the file may have changed.
    press(&mut app, "\n");
    let yes = effective::current().keys(Act::Answer(true))[0];
    app.on_key(yes.pressed());
    assert_eq!(last_message(&app), "keys changed");
    let now = effective::current();
    for act in ids::bindable(&plugins) {
        assert_eq!(own(&now.keys(act)), own(&want.keys(act)), "{act:?}");
    }
    assert_eq!(Effective::new(&kept(&app), &plugins).problems, Vec::<String>::new());
}

/// An import that puts yes back on `y`, taken with the yes key as it is here (`A`): the import's own question is
/// answered with the key the file gave yes, not the one it's putting back.
#[test]
fn an_import_that_moves_yes_is_taken_with_yes_as_it_is() {
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("dialog.yes", &["A"])]));
    app.preview_keys("Keys".into(), Keybinds::default(), None, 0);
    press(&mut app, "\ny");
    assert_ne!(last_message(&app), "keys changed", "y isn't yes here");
    press(&mut app, "A");
    assert_eq!(last_message(&app), "keys changed");
    assert_eq!(
        own(&effective::current().keys(Act::Answer(true))),
        own(&Effective::new(&Keybinds::default(), &manifests()).keys(Act::Answer(true)))
    );
}

/// Signed out before the keys settled, nothing's published, and nothing's due any more.
#[cfg(feature = "account")]
#[test]
fn signed_out_before_they_settle_nothing_is_published() {
    let (mut app, _dir) = app_with(library());
    app.profile.account.info = Some(signed_in());
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    app.profile.account.info = None;
    app.publishing.due = Some(Instant::now());
    app.publish_keys();
    assert!(app.publishing.due.is_none() && !app.publishing.running && app.publishing.error.is_none());
}

/// The directory and the account's data server on this computer, for this test's process, with
/// publishing to an account on (keys are loaded and published behind its flag).
#[cfg(feature = "account")]
fn network() -> mock_pds::MockPds {
    let pds = mock_pds::MockPds::start();
    pds.set_flags(&[(locallibrary::flags::keys::ATMOSPHERE_PUBLISHING, true, 0)], &[]);
    directory_at(&pds.url);
    pds
}

/// Local Network's directory and website at `url`, for this test's process.
#[cfg(feature = "account")]
fn directory_at(url: &str) {
    // SAFETY: nextest runs each test in a process of its own, and nothing running reads the
    // environment yet (the pretend server's thread never does).
    unsafe {
        std::env::set_var("LOCALLIBRARY_HAPPYVIEW_URL", url);
        std::env::set_var("LOCALLIBRARY_WEBSITE_URL", url);
    }
}

/// A keybinds record giving `next` the next track.
#[cfg(feature = "account")]
fn record(next: &str) -> serde_json::Value {
    json!({
        "$type": locallibrary::atmosphere::lexicon::KEYBINDS,
        "bindings": [{ "action": "playback.next", "keys": [next] }],
        "updatedAt": "2026-11-20T18:00:00.000Z"
    })
}

/// Signed in at `pds`, as a sign-in leaves it: the account read again, then its keys (signing in
/// itself needs a browser).
#[cfg(feature = "account")]
fn signs_in(app: &mut App, pds: &str) {
    let scopes = locallibrary::atmosphere::player_scopes().join(" ");
    let session =
        session::session_json(session::DID, "s1", pds, &scopes, Some("refresh-1"), "2099-01-01T00:00:00.000Z");
    session::sign_in_as(&app.vault_root, session);
    app.profile.account.load(&app.vault_root);
    assert!(app.profile.account.signed_in());
    app.keys_after_sign_in();
}

#[cfg(feature = "account")]
fn said(app: &App, message: &str) -> bool {
    app.log.iter().any(|(m, ..)| m == message)
}

/// Signing in with keys set here and none on the account publishes them, and says so.
#[cfg(feature = "account")]
#[test]
fn signing_in_publishes_the_keys_here_when_the_account_has_none() {
    let pds = network();
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    signs_in(&mut app, &pds.url);
    wait(&mut app, |a| said(a, "published your keys"));
    assert!(app.publishing.published);
    let (stored, _) = pds.record(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self").unwrap();
    assert_eq!(stored["bindings"], json!([{ "action": "playback.next", "keys": ["]"] }]));
}

/// Signing in where the account has the keys set here changes nothing, and they count as
/// published.
#[cfg(feature = "account")]
#[test]
fn signing_in_with_the_same_keys_leaves_them_be() {
    let pds = network();
    pds.put(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self", record("]"));
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    signs_in(&mut app, &pds.url);
    wait(&mut app, |a| a.publishing.published);
    assert!(app.modal.is_none());
    assert!(!app.log.iter().any(|(m, ..)| m.contains("your keys")), "{:?}", app.log);
    assert_eq!(kept(&app).keys["playback.next"], ["]"]);
}

/// Signing in where the account has other keys shows what they'd change, to take or not.
#[cfg(feature = "account")]
#[test]
fn signing_in_with_other_keys_published_offers_them() {
    let pds = network();
    pds.put(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self", record("]"));
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["["])]));
    signs_in(&mut app, &pds.url);
    wait(&mut app, |a| matches!(a.modal, Some(Modal::Pick(_))));
    let Some(Modal::Pick(p)) = &app.modal else { unreachable!() };
    assert_eq!(p.title, format!("Your keys from {}", session::DID));
    let rows: Vec<(&str, &str)> = p.items.iter().map(|i| (i.label.as_str(), i.detail.as_str())).collect();
    assert_eq!(rows, [("next track", "[ → ]")]);
    press(&mut app, "\ny");
    assert_eq!(effective::current().keys(Act::Next), [K::Ch(']')]);
    // The account's own keys aren't someone else's to credit.
    press(&mut app, ":change the keys\n");
    let s = crate::tui::ui::screen(&mut app, 160, 45);
    assert!(!s.contains("Some keys from"), "{s}");

    // Keys the account took from someone keep their credit.
    let mut credited = record("]");
    credited["from"] = json!("did:plc:dj");
    pds.put(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self", credited);
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["["])]));
    signs_in(&mut app, &pds.url);
    wait(&mut app, |a| matches!(a.modal, Some(Modal::Pick(_))));
    press(&mut app, "\ny");
    assert_eq!(kept(&app).from.as_deref(), Some("did:plc:dj"));
}

/// While publishing to an account is off, signing in and changing the keys keep them here
/// without an error: the Keys screen says why they aren't published.
#[cfg(feature = "account")]
#[test]
fn with_publishing_off_the_keys_stay_here_quietly() {
    let pds = mock_pds::MockPds::start();
    directory_at(&pds.url);
    let (mut app, _dir) = app_with(library());
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    signs_in(&mut app, &pds.url);
    wait(&mut app, |a| a.job.is_none());
    app.set_keybinds(binds(&[("playback.next", &["["])]));
    app.publishing.due = Some(Instant::now());
    app.publish_keys();
    wait(&mut app, |a| !a.publishing.running);
    let errors: Vec<_> = app.log.iter().filter(|(_, level, _)| *level == Level::Error).collect();
    assert!(errors.is_empty(), "{errors:?}");
    assert_eq!(app.publishing.error.as_deref(), Some("publishing to an Atmosphere account isn't available yet"));
    assert!(pds.record(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self").is_none());
}

/// Signed in but the directory can't be reached, the account's keys can't be read: it says so.
#[cfg(feature = "account")]
#[test]
fn signing_in_when_the_directory_cant_be_reached_says_so() {
    // A port nothing listens on: port 1 needs root, so no test's server can take it.
    let closed = "http://127.0.0.1:1".to_string();
    directory_at(&closed);
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    signs_in(&mut app, &closed);
    let failed = |a: &App| a.log.iter().any(|(m, ..)| m.starts_with("your published keys couldn't be read: "));
    wait(&mut app, failed);
    assert!(app.modal.is_none());
}

/// Whatever keys are set here (none, or one for the next track) and whatever the account has published (none, the
/// same, others, or the directory out of reach), signing in ends where it should: keys only here are published, keys
/// only on the account are taken, the same keys count as published, different ones are offered to take or leave,
/// and an unreachable directory is said with the keys here left as they were.
#[cfg(feature = "account")]
#[hegel::test(test_cases = 24)]
fn prop_signing_in_settles_the_keys_here_and_the_accounts(tc: hegel::TestCase) {
    let here: Option<&str> = tc.draw(gs::sampled_from(vec![None, Some("]"), Some("[")]));
    let theirs: Option<&str> = tc.draw(gs::sampled_from(vec![None, Some("]"), Some("[")]));
    let reachable = tc.draw(gs::booleans());
    // The keys in use are the process's: each case starts from the player's own, as a new player does.
    effective::install(Effective::defaults());
    let pds = network();
    let url = if reachable {
        pds.url.clone()
    } else {
        // Port 1 needs root, so no test's server answers there.
        "http://127.0.0.1:1".to_string()
    };
    directory_at(&url);
    if let Some(k) = theirs {
        pds.put(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self", record(k));
    }
    // Publishing on, as the cache has it: the palette offers importing only then.
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    if let Some(k) = here {
        app.set_keybinds(binds(&[("playback.next", &[k])]));
    }
    // Or, signed out, imports someone's: theirs offered when they published any, else said.
    if tc.draw(gs::booleans()) {
        let dj = if theirs.is_some() { session::DID } else { "did:plc:nobody" };
        press(&mut app, &format!(":import someone's keys\n{dj}\n"));
        let reading = last_message(&app).to_string();
        wait(&mut app, |a| last_message(a) != reading || matches!(a.modal, Some(Modal::Pick(_))));
        let offered = matches!(app.modal, Some(Modal::Pick(_)));
        assert_eq!(offered, reachable && theirs.is_some() && here != theirs, "{:?}", app.log.back());
        return;
    }
    signs_in(&mut app, &url);
    let next = |app: &App| kept(app).keys.get("playback.next").map(|k| k[0].clone());
    let here = here.map(String::from);
    if !reachable {
        wait(&mut app, |a| a.log.iter().any(|(m, ..)| m.starts_with("your published keys couldn't be read: ")));
        assert!(app.modal.is_none());
        assert_eq!(next(&app), here);
        return;
    }
    match (here.as_deref(), theirs) {
        (Some(k), None) => {
            wait(&mut app, |a| said(a, "published your keys"));
            let (stored, _) = pds.record(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self").unwrap();
            assert_eq!(stored["bindings"], json!([{ "action": "playback.next", "keys": [k] }]));
        }
        (None, None) => {
            wait(&mut app, |a| a.job.is_none() && !a.publishing.running);
            assert!(pds.record(session::DID, locallibrary::atmosphere::lexicon::KEYBINDS, "self").is_none());
        }
        (None, Some(t)) => {
            wait(&mut app, |a| next(a).is_some());
            assert_eq!(next(&app).as_deref(), Some(t), "the account's are taken");
        }
        (Some(k), Some(t)) if k == t => {
            wait(&mut app, |a| a.publishing.published);
            assert!(app.modal.is_none());
        }
        (Some(k), Some(t)) => {
            wait(&mut app, |a| matches!(a.modal, Some(Modal::Pick(_))));
            let take = tc.draw(gs::booleans());
            press(&mut app, if take { "\ny" } else { "\u{1b}" });
            assert_eq!(next(&app).as_deref(), Some(if take { t } else { k }));
        }
    }
}

/// `import someone's keys…` asks whose, reads theirs from the directory, and shows what they'd
/// change; someone with none published is said.
#[cfg(feature = "account")]
#[test]
fn importing_someones_keys_reads_them_and_shows_the_changes() {
    let pds = network();
    let dj = "did:plc:someoneelse";
    pds.put(dj, locallibrary::atmosphere::lexicon::KEYBINDS, "self", record("]"));
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    press(&mut app, ":import someone's keys\n");
    let Some(Modal::Prompt(p)) = &app.modal else { panic!("{}", last_message(&app)) };
    assert_eq!(p.label, "Import the keys of (a handle or DID)");
    press(&mut app, &format!("{dj}\n"));
    assert_eq!(last_message(&app), format!("reading {dj}'s keys…"));
    wait(&mut app, |a| matches!(a.modal, Some(Modal::Pick(_))));
    let Some(Modal::Pick(p)) = &app.modal else { unreachable!() };
    assert_eq!(p.title, format!("Keys from {dj}"));
    press(&mut app, "\ny");
    assert_eq!(effective::current().keys(Act::Next), [K::Ch(']')]);
    assert_eq!(kept(&app).from.as_deref(), Some(dj));

    press(&mut app, ":import someone's keys\ndid:plc:nobody\n");
    let reading = last_message(&app).to_string();
    wait(&mut app, |a| last_message(a) != reading);
    assert!(app.modal.is_none(), "{}", last_message(&app));
    assert!(matches!(app.log.back(), Some((_, crate::tui::app::Level::Error, _))), "{:?}", app.log.back());
}

/// `take down your published keys…` asks with what's published, then deletes it. After that a
/// change stays on this computer, and the Keys screen says so, until `publish your keys`.
#[cfg(feature = "account")]
#[test]
fn taking_the_keys_down_keeps_changes_here_until_published() {
    let keybinds = locallibrary::atmosphere::lexicon::KEYBINDS;
    let pds = network();
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    press(&mut app, ":take down your published keys\n");
    assert_eq!(last_message(&app), "sign in to take your keys down");
    press(&mut app, ":publish your keys\n");
    assert_eq!(last_message(&app), "sign in to publish your keys");
    pds.put(session::DID, keybinds, "self", record("]"));
    app.set_keybinds(binds(&[("playback.next", &["]"])]));
    signs_in(&mut app, &pds.url);
    wait(&mut app, |a| a.publishing.published);

    press(&mut app, ":take down your published keys\n");
    wait(&mut app, |a| matches!(a.modal, Some(Modal::Ask(..))));
    let Some(Modal::Ask(question, _)) = &app.modal else { unreachable!() };
    assert!(question.starts_with("take down your keys, published as"), "{question}");
    press(&mut app, "y");
    wait(&mut app, |a| said(a, "took your keys down; they stay on this computer until you publish them"));
    assert!(pds.record(session::DID, keybinds, "self").is_none());
    app.set_keybinds(binds(&[("playback.next", &["["])]));
    assert!(app.publishing.due.is_none(), "a change after the takedown isn't published");
    press(&mut app, ":change the keys\n");
    let s = crate::tui::ui::screen(&mut app, 160, 45);
    assert!(s.contains("Taken down from your account."), "{s}");
    press(&mut app, "\u{1b}");

    press(&mut app, ":publish your keys\n");
    wait(&mut app, |a| a.publishing.published && !a.publishing.running);
    let (stored, _) = pds.record(session::DID, keybinds, "self").unwrap();
    assert_eq!(stored["bindings"], json!([{ "action": "playback.next", "keys": ["["] }]));
    assert!(!app.publishing.kept_off);
}

/// Whatever the account has and whatever the session may do, taking the keys down ends with
/// nothing published only when the session may delete and the answer is yes, and only then keeps
/// a later change here; `publish your keys` always publishes again.
#[cfg(feature = "account")]
#[hegel::test(test_cases = 12)]
fn prop_a_takedown_keeps_the_keys_off_only_once_its_done(tc: hegel::TestCase) {
    let keybinds = locallibrary::atmosphere::lexicon::KEYBINDS;
    let published: bool = tc.draw(gs::booleans());
    let may_delete: bool = tc.draw(gs::booleans());
    let yes: bool = tc.draw(gs::booleans());
    let pds = network();
    if published {
        pds.put(session::DID, keybinds, "self", record("]"));
    }
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    let scopes = match may_delete {
        true => locallibrary::atmosphere::player_scopes().join(" "),
        false => format!("atproto repo:{keybinds}?action=create&action=update"),
    };
    let session = session::session_json(session::DID, "s1", &pds.url, &scopes, None, "2099-01-01T00:00:00.000Z");
    session::sign_in_as(&app.vault_root, session);
    app.profile.account.load(&app.vault_root);
    press(&mut app, ":take down your published keys\n");
    wait(&mut app, |a| matches!(a.modal, Some(Modal::Ask(..))));
    press(&mut app, if yes { "y" } else { "\u{1b}" });
    let taken = yes && may_delete;
    if yes {
        wait(&mut app, |a| a.publishing.kept_off || last_message(a).starts_with("your keys weren't taken down: "));
    }
    assert_eq!(app.publishing.kept_off, taken);
    assert_eq!(pds.record(session::DID, keybinds, "self").is_some(), published && !taken);
    app.set_keybinds(binds(&[("playback.next", &["["])]));
    assert_eq!(app.publishing.due.is_none(), taken, "a change is published unless taken down");

    app.publishing.due = None;
    press(&mut app, ":publish your keys\n");
    wait(&mut app, |a| !a.publishing.running && (a.publishing.published || a.publishing.error.is_some()));
    assert!(!app.publishing.kept_off);
    assert!(pds.record(session::DID, keybinds, "self").is_some(), "{:?}", app.publishing.error);
}

/// A session from before the player could take keys down is asked about it with a warning, and a
/// yes says why nothing came down.
#[cfg(feature = "account")]
#[test]
fn a_session_that_cant_take_the_keys_down_says_why() {
    let keybinds = locallibrary::atmosphere::lexicon::KEYBINDS;
    let pds = network();
    pds.put(session::DID, keybinds, "self", record("]"));
    let (mut app, _dir) = app_with(library());
    publishing_on(&mut app);
    let old = format!("atproto repo:{keybinds}?action=create&action=update");
    let session = session::session_json(session::DID, "s1", &pds.url, &old, None, "2099-01-01T00:00:00.000Z");
    session::sign_in_as(&app.vault_root, session);
    app.profile.account.load(&app.vault_root);
    press(&mut app, ":take down your published keys\n");
    wait(&mut app, |a| matches!(a.modal, Some(Modal::Ask(..))));
    let Some(Modal::Ask(question, _)) = &app.modal else { unreachable!() };
    assert!(question.contains("this session can't take it down yet: sign in again"), "{question}");
    press(&mut app, "y");
    wait(&mut app, |a| last_message(a).starts_with("your keys weren't taken down: "));
    assert!(pds.record(session::DID, keybinds, "self").is_some());
    assert!(!app.publishing.kept_off);
}
