use hegel::generators as gs;
use locallibrary::api::{self, PullRequest};
use locallibrary::{Ctx, Device};
use ratatui::crossterm::event::KeyCode;

use super::super::app::View;
use super::super::app::testing::{blank, demo_drive, key, last_message, press, wait};
use super::super::drives::{DriveRow, Report, Tone};
use super::*;

/// The models remembered for `library` in the store at `app`'s, and none when it has none of
/// its own.
fn remembered(app: &App, library: Uuid) -> Vec<String> {
    let store = Store::open(&app.store_root).unwrap();
    let r = api::players_show(&store).unwrap();
    r.libraries.into_iter().find(|l| l.id == library).map(|l| l.models).unwrap_or_default()
}

/// The picker open now: its title and which models are marked.
fn picker(app: &App) -> (String, Vec<String>) {
    let Some(Modal::Pick(p)) = &app.modal else { panic!("no picker: {}", last_message(app)) };
    let marks = p.marks.as_ref().expect("several can be marked");
    let marked = api::player_models().iter().zip(marks).filter(|(_, m)| **m).map(|(m, _)| m.name.to_string()).collect();
    (p.title.clone(), marked)
}

/// The demo drive's check, run from the palette, as its report's lines.
fn checked(app: &mut App) -> Vec<(Tone, String)> {
    press(app, ":check the drive for problems\n");
    wait(app, |a| a.job.is_none());
    let Some(Modal::Report(Report { lines, .. })) = app.modal.take() else {
        panic!("no report: {}", last_message(app))
    };
    lines
}

/// The issue's own test: the demo drive saved in a store, a check warns that no models are
/// remembered and points at the command; picking two there remembers them for the drive's
/// library, and the next check is for those two.
#[test]
fn picking_two_models_remembers_them_for_the_drives_checks() {
    let (_dir, root) = demo_drive();
    let mut app = super::super::app::testing::app_on(&root);
    let store = Store::open_or_init(&app.store_root).unwrap();
    let pull = PullRequest {
        drive: root.display().to_string(),
        library: Some("Demo".into()),
        new_library: true,
        ..Default::default()
    };
    api::pull(&store, &pull, &Ctx::silent()).unwrap();
    let drive = Device::open(&root).unwrap().info();
    let id = drive.library_id.expect("pulled");
    app.library_names.insert(id, "Demo".into());
    app.drives = vec![drive];

    let lines = checked(&mut app);
    assert!(
        lines.contains(&(Tone::Faint, "DEMO: no player models remembered (set them with : players)".into())),
        "{lines:#?}"
    );
    // Without models, what the players can't read is a warning, and says nothing of a shell.
    let players: Vec<_> = lines.iter().filter(|(_, l)| l.starts_with("no player models given")).collect();
    assert!(!players.is_empty() && players.iter().all(|(t, l)| *t == Tone::Warning && !l.contains('`')), "{lines:#?}");

    press(&mut app, ":player models\n");
    wait(&mut app, |a| a.job.is_none());
    assert_eq!(picker(&app), ("Which players will you play on?".into(), vec![]));
    let s = super::super::ui::screen(&mut app, 120, 40);
    assert!(s.contains("remembered for Demo's drives: check uses them from now on") && s.contains("all-in-one"), "{s}");
    press(&mut app, "XDJ-AZ ");
    for _ in "XDJ-AZ".chars() {
        key(&mut app, KeyCode::Backspace);
    }
    press(&mut app, "CDJ-3000X \n");
    wait(&mut app, |a| a.job.is_none());
    assert_eq!(last_message(&app), "CDJ-3000X, XDJ-AZ for Demo's drives: check uses them from now on");
    assert_eq!(remembered(&app, id), ["CDJ-3000X", "XDJ-AZ"]);
    // Opened again, it has them marked, and taking them as they are changes nothing.
    press(&mut app, ":player models\n");
    wait(&mut app, |a| a.job.is_none());
    assert_eq!(picker(&app).1, ["CDJ-3000X", "XDJ-AZ"]);
    press(&mut app, "\n");
    wait(&mut app, |a| a.job.is_none());
    assert_eq!(remembered(&app, id), ["CDJ-3000X", "XDJ-AZ"]);

    let lines = checked(&mut app);
    assert!(
        lines.contains(&(Tone::Faint, "DEMO: CDJ-3000X, XDJ-AZ (remembered for its library)".into())),
        "{lines:#?}"
    );
    assert!(!lines.iter().any(|(_, l)| l.contains("no player models")), "{lines:#?}");
}

/// With nothing whose library is known, it says what's wanted instead of opening the list.
#[test]
fn without_a_library_it_says_what_it_needs() {
    let (mut app, _store) = blank(View::Library);
    app.players();
    assert_eq!((last_message(&app), app.job.is_none()), ("no drive: plug one in, or open one in the library", true));

    let (_dir, root) = demo_drive();
    let mut app = super::super::app::testing::app_on(&root);
    app.drives = vec![Device::open(&root).unwrap().info()];
    app.players();
    assert_eq!(last_message(&app), "DEMO isn't in the store yet: save a snapshot of it first");

    let (mut app, _store) = blank(View::Drives);
    app.drive_header = Some(DriveRow::Unlinked);
    app.players();
    assert_eq!(last_message(&app), "select a library, or one of its drives");
    assert!(app.modal.is_none() && app.job.is_none());
}

/// On a library's row in the Drives view, the list marks the models a check would use for it
/// (its own, or else every library's), and whatever's marked when it's taken is what's
/// remembered for it after, nothing marked forgetting its own.
#[hegel::test(test_cases = 40)]
fn prop_the_models_marked_are_the_ones_remembered(tc: hegel::TestCase) {
    let models = api::player_models();
    let subset = |tc: &hegel::TestCase| -> Vec<bool> {
        (0..models.len()).map(|_| tc.draw(gs::integers::<u8>().max_value(3)) == 0).collect()
    };
    let names = |marks: &[bool]| -> Vec<String> {
        models.iter().zip(marks).filter(|(_, m)| **m).map(|(m, _)| m.name.to_string()).collect()
    };
    let (mut app, _store) = blank(View::Drives);
    let store = Store::open_or_init(&app.store_root).unwrap();
    let home = store.create_library("Home").unwrap().id;
    app.library_names.insert(home, "Home".into());
    app.drive_header = Some(DriveRow::Library(home));
    let (own, every) = (subset(&tc), subset(&tc));
    for (marks, library) in [(&own, Some(home.to_string())), (&every, None)] {
        if marks.contains(&true) {
            api::players_set(&store, &SetPlayers { models: names(marks), library }).unwrap();
        }
    }

    press(&mut app, ":player models\n");
    wait(&mut app, |a| a.job.is_none());
    let used = if own.contains(&true) { &own } else { &every };
    let (title, marked) = picker(&app);
    assert_eq!((title.as_str(), marked), ("Which players will you play on?", names(used)));

    let toggled = subset(&tc);
    for t in &toggled {
        if *t {
            press(&mut app, " ");
        }
        key(&mut app, KeyCode::Down);
    }
    press(&mut app, "\n");
    wait(&mut app, |a| a.job.is_none());
    let want: Vec<bool> = used.iter().zip(&toggled).map(|(u, t)| u != t).collect();
    assert_eq!(remembered(&app, home), names(&want), "{}", last_message(&app));
    let said = last_message(&app);
    match want.contains(&true) {
        true => assert_eq!(said, format!("{} for Home's drives: check uses them from now on", names(&want).join(", "))),
        false => assert!(said.starts_with("no player models for Home's drives"), "{said}"),
    }
}
