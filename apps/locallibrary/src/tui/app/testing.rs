//! What the TUI's tests share: the test library and the demo drive, apps showing them, keys and
//! clicks given the way a person gives them, and waiting for the work the app does in the
//! background.

use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use locallibrary::anlz::{Beat, Cue, TrackAnalysis, WaveColumn, WaveLayer, Waveform, WaveformStyle};
use locallibrary::api::{DriveStatus, FleetDrive};
use locallibrary::model::TrackColor;
use locallibrary::sets::{Set, SetEntry};
use locallibrary::{Device, DeviceInfo, Library, Playlist, Track, paths};
use ratatui::crossterm::event::{KeyCode, KeyEvent, KeyModifiers, MouseButton, MouseEvent, MouseEventKind};
use ratatui::layout::Rect;
use serde_json::{Value, json};
use tempfile::TempDir;

use super::super::audio::Audio;
use super::super::audio::tests::wav;
use super::super::edits::{Job, Modal};
use super::super::ui::screen;
use super::{App, Msg, NowPlaying, View};

// Copying a folder with its files' modification times, as the library's and the CLI's tests do.
#[path = "../../../../../crates/locallibrary/tests/support/files.rs"]
mod files;
pub use files::{Template, copy_dir};

/// A track at `/Contents/<id>.mp3` with no BPM (0): the player's tests set the tempos they show.
pub fn track(id: u32, artist: &str, title: &str) -> Track {
    Track { bpm: 0.0, ..loclib_model::test_util::track(id, artist, title, &format!("/Contents/{id}.mp3")) }
}

/// Four tracks (two of them the same recording), a folder with a playlist, and a history list.
pub fn library() -> Library {
    let mut a = track(1, "Daft Punk", "Around the World");
    a.key = "8A".into();
    a.bpm = 121.0;
    a.rating = 5;
    a.genre = "House".into();
    a.color = Some(TrackColor::Aqua);
    a.date_added = "2026-09-30".into();
    a.play_count = 2;
    let mut b = track(2, "floorplan", "Never Grow Old");
    b.key = "Am".into();
    b.bpm = 128.0;
    b.rating = 3;
    b.genre = "Techno".into();
    b.date_added = "2025-01-02".into();
    b.duration_secs = 420;
    let mut c = track(3, "Floorplan", "Tell You No Lie");
    c.key = "3B".into();
    c.bpm = 124.9;
    c.genre = "techno".into();
    let mut d = a.clone();
    d.id = 4;
    d.file_path = "/Contents/copy/1.mp3".into();
    let playlist = |id, parent, name: &str, folder, track_ids| Playlist {
        id,
        parent_id: parent,
        name: name.into(),
        is_folder: folder,
        sort_order: 0,
        track_ids,
    };
    Library {
        tracks: vec![a, b, c, d],
        playlists: vec![playlist(1, None, "Sets", true, vec![]), playlist(2, Some(1), "Friday", false, vec![2, 1, 3])],
        history_playlists: 1,
        history: vec![playlist(9, None, "HISTORY 001", false, vec![3, 2])],
    }
}

/// A set played on `date` (`2026-10-03`), made now.
pub fn set(id: &str, date: &str, title: Option<&str>, venue: Option<&str>, tracks: Vec<SetEntry>) -> Set {
    let at = loclib_model::timestamp::now();
    Set {
        id: id.into(),
        title: title.map(String::from),
        date: date.parse().unwrap(),
        venue: venue.map(String::from),
        tracks,
        created_at: at,
        updated_at: at,
        ..Default::default()
    }
}

/// The demo export from the library's fixtures, with placeholder audio, as the drive `DEMO` in a
/// temporary folder.
pub fn demo_drive() -> (TempDir, PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let root = demo_drive_in(dir.path(), "DEMO");
    (dir, root)
}

/// [`demo_drive`], as the drive `name` in `dir`.
pub fn demo_drive_in(dir: &Path, name: &str) -> PathBuf {
    let fixture =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../crates/locallibrary/tests/fixtures/rekordcrate/demo_tracks");
    let root = dir.join(name);
    copy_dir(&fixture, &root);
    let device = Device::open_export(&root).unwrap();
    for t in device.library().unwrap().tracks {
        let p = device.path(&paths::key(&t.file_path));
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, "audio".repeat(100)).unwrap();
    }
    device.root().to_path_buf()
}

/// What a frame writes, kept where the test can read it.
#[derive(Clone, Default)]
pub struct Written(pub std::sync::Arc<std::sync::Mutex<Vec<u8>>>);

impl std::io::Write for Written {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Whether `LOCALLIBRARY_BLESS=1` asks for the files tests check to be written instead.
pub fn blessing() -> bool {
    std::env::var_os("LOCALLIBRARY_BLESS").is_some_and(|v| v == "1")
}

/// `path` holds `made`, or with `LOCALLIBRARY_BLESS=1` now does. `rerun` says how to update it.
pub fn holds(path: &Path, made: &str, rerun: &str) {
    if blessing() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        return std::fs::write(path, made).unwrap();
    }
    let on_disk = std::fs::read_to_string(path).unwrap_or_default();
    assert!(on_disk == made, "{} isn't what the player makes: update it with\n  {rerun}", path.display());
}

/// A hot cue (`hot`: 0 is A), or a memory cue, at `start_ms`; a loop when it has an end.
pub fn cue(hot: Option<u8>, start_ms: u32, end_ms: Option<u32>) -> Cue {
    Cue {
        hot_cue: hot,
        start_ms,
        end_ms,
        comment: String::new(),
        color: None,
        color_id: 0,
        loop_beats: None,
        active_loop: false,
    }
}

/// A grid at `bpm` from `first_ms`, `n` beats long.
pub fn grid(first_ms: u32, bpm: f64, n: u32) -> Vec<Beat> {
    let len = 60_000.0 / bpm;
    (0..n)
        .map(|i| Beat { beat_number: (i % 4 + 1) as u16, bpm, time_ms: first_ms + (i as f64 * len).round() as u32 })
        .collect()
}

/// A waveform of `n` columns at 150 a second, its back layer rising and falling every ten.
pub fn wave(n: usize) -> Waveform {
    let columns = (0..n)
        .map(|i| WaveColumn {
            back: WaveLayer { height: (i % 10) as f32 / 10.0, color: [200, 50, 50] },
            front: WaveLayer { height: 0.0, color: [255, 255, 255] },
        })
        .collect();
    Waveform { style: WaveformStyle::Rgb, columns_per_sec: Some(150.0), columns }
}

/// What the vault and the drive's logbook know of the drive `drive`, as the Drives view reads it:
/// in the library `library`, and nothing more.
pub fn fleet(drive: DeviceInfo, library: Option<&str>) -> FleetDrive {
    FleetDrive {
        status: DriveStatus {
            drive,
            export: library.map(Into::into),
            relation: None,
            head: None,
            back_from_set: None,
            settings_drift: 0,
            error: None,
        },
        role: None,
        read_only: false,
        low_space: false,
        log: None,
        same_identity_as: Vec::new(),
        exported_over_edits: 0,
        copy_of: None,
        behind: None,
    }
}

/// An app showing the test library on a drive (an empty folder: nothing on it can be played or
/// edited) with no audio and no background polling.
pub fn app_with(lib: Library) -> (App, TempDir) {
    let dir = tempfile::tempdir().unwrap();
    (App::with_library(dir.path(), lib), dir)
}

/// An app showing the rekordbox export at `root` (its vault inside it).
pub fn app_on(root: &Path) -> App {
    App::with_library(root, Device::open_export(root).unwrap().library().unwrap())
}

/// An app with no drive open, showing `view`, its vault (not made yet) in a temporary folder.
pub fn blank(view: View) -> (App, TempDir) {
    let dir = tempfile::tempdir().unwrap();
    let mut app = App::blank(dir.path().join("vault"), None);
    app.view = view;
    (app, dir)
}

/// [`app_with`] the test library, its first track playing with `analysis` (its audio still
/// opening, so a jump shows as where playback will start), and no audio device.
pub fn playing(analysis: TrackAnalysis) -> (App, TempDir) {
    playing_in(library(), analysis)
}

/// [`playing`], with `lib` in place of the test library.
pub fn playing_in(lib: Library, analysis: TrackAnalysis) -> (App, TempDir) {
    let (mut app, dir) = app_with(lib);
    let l = app.loaded.as_ref().unwrap();
    let (track, root) = (l.library.tracks[0].clone(), l.root().to_path_buf());
    app.now = Some(NowPlaying {
        id: 1,
        key: None,
        root,
        analysis,
        waves: Default::default(),
        filled: Default::default(),
        art: None,
        duration: Duration::from_secs(300),
        phrases: Vec::new(),
        matches: None,
        playlists: Vec::new(),
        loading: false,
        opening: true,
        advancing: false,
        track,
    });
    (app, dir)
}

/// An image of one colour, as a file holds it.
pub fn png(colour: [u8; 3]) -> Vec<u8> {
    let mut png = Vec::new();
    image::RgbImage::from_pixel(8, 8, image::Rgb(colour))
        .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
        .unwrap();
    png
}

/// Embeds a cover of one colour in the audio file at `path`, big enough to be artwork (an 8 px one
/// isn't).
pub fn embed_cover(path: &Path, colour: [u8; 3]) {
    use locallibrary::artwork::{Artwork, embed_in_file};
    let mut big = Vec::new();
    let image = image::RgbImage::from_pixel(300, 300, image::Rgb(colour));
    image.write_to(&mut std::io::Cursor::new(&mut big), image::ImageFormat::Png).unwrap();
    embed_in_file(path, &Artwork::from_bytes(&big).unwrap()).unwrap();
}

/// [`playing`], with cover art.
pub fn on_deck_art() -> (App, TempDir) {
    let (mut app, dir) = playing(TrackAnalysis::default());
    app.now.as_mut().unwrap().art = loclib_waveform::Art::decode(&png([200, 40, 90]));
    (app, dir)
}

/// Half-second WAV tracks at these sample rates on a drive (track `n` holds samples of `1000 n`),
/// queued and playing from the first, into a mixer at 8 kHz that's returned.
pub fn playing_wavs(rates: &[u32]) -> (TempDir, App, rodio::mixer::MixerSource) {
    playing_files(&rates.iter().map(|&r| (r, r as usize / 2)).collect::<Vec<_>>())
}

/// [`playing_wavs`], with tracks of so many samples at each rate.
pub fn playing_files(files: &[(u32, usize)]) -> (TempDir, App, rodio::mixer::MixerSource) {
    let dir = tempfile::tempdir().unwrap();
    std::fs::create_dir(dir.path().join("Contents")).unwrap();
    let mut tracks = Vec::new();
    for (id, &(rate, samples)) in (1u32..).zip(files) {
        std::fs::write(dir.path().join(format!("Contents/{id}.wav")), wav(rate, samples, 1000 * id as i16)).unwrap();
        let mut t = track(id, "DJ", &format!("Track {id}"));
        t.file_path = format!("/Contents/{id}.wav");
        t.duration_secs = 0; // half a second, as the file says
        tracks.push(t);
    }
    let n = tracks.len();
    let mut app = App::with_library(dir.path(), Library { tracks, ..Default::default() });
    let (mut audio, out) = Audio::offline(8000);
    audio.set_volume(1.0);
    app.audio = Some(audio);
    let l = app.loaded.as_ref().unwrap();
    let (library, root) = (l.library.clone(), l.root().to_path_buf());
    app.play_tracks(library, (0..n).collect(), root, 0);
    (dir, app, out)
}

/// Whether the track opener is done with `n`: its file open (or not) and its analysis read.
fn open_and_read(n: &NowPlaying) -> bool {
    !n.opening && !n.loading
}

/// Wait for the output asked for (if any) to open, or not, before what the track opener sends:
/// a track's file and its output then always arrive in that order, never in whichever order
/// their threads got there.
pub fn output_first(app: &mut App) {
    handle_only(app, |a| a.deck.opening.is_some(), |msg| matches!(msg, Msg::Output(..)));
}

/// Wait for the track playing to be open and its analysis read, so what a test sets on it
/// isn't replaced by the analysis arriving after.
pub fn opened(app: &mut App) {
    output_first(app);
    wait(app, |a| a.now.as_ref().is_some_and(open_and_read));
}

/// Wait for the track opener to finish what it was asked for (the track playing and the one
/// opened ahead), after the output asked for alongside them, so a test step after it acts on
/// them open. (To act while one is still opening, hold the opener: see `App::opener_idle`.)
#[track_caller]
pub fn opens_done(app: &mut App) {
    output_first(app);
    let done =
        |a: &App| a.now.as_ref().is_none_or(open_and_read) && a.upcoming.as_ref().is_none_or(|u| open_and_read(&u.now));
    wait(app, |a| a.deck.opening.is_none() && done(a));
}

/// The first read of the drives under way, as it is when the player starts.
pub fn reading_drives(app: &mut App) {
    app.listed = false;
    app.drives_in_flight = true;
}

/// A job as the player runs one: planning, or writing (and whether it's too late to stop).
pub fn job(writing: bool, committed: bool) -> Job {
    Job {
        id: 99,
        label: if writing { "Writing TEST".into() } else { "Planning".into() },
        detail: String::new(),
        cancel: Default::default(),
        writing,
        committed,
        too_late: "writing the drive: too late to stop",
        started: Instant::now(),
        touched: Vec::new(),
        after: None,
    }
}

/// Typing `keys`, one by one: `\n` is enter, `\t` tab, `\u{1b}` esc and `\u{7f}` del.
pub fn press(app: &mut App, keys: &str) {
    for c in keys.chars() {
        let code = match c {
            '\n' => KeyCode::Enter,
            '\t' => KeyCode::Tab,
            '\u{1b}' => KeyCode::Esc,
            '\u{7f}' => KeyCode::Delete,
            c => KeyCode::Char(c),
        };
        // As a terminal sends them: capitals with shift.
        let shifted = c.is_ascii_uppercase();
        app.on_key(KeyEvent::new(code, if shifted { KeyModifiers::SHIFT } else { KeyModifiers::NONE }));
    }
}

/// A dialog, the outputs list, the help or the log is open: drawn over the screen, it covers the
/// header and footer when it doesn't fit between them.
pub fn overlay(app: &App) -> bool {
    app.help || app.show_log || app.modal.is_some() || app.deck.outputs.is_some() || app.keys.is_some()
}

/// Esc, saying yes when it asks whether to stop the job under way, or to quit while something is.
pub fn esc_and_yes(app: &mut App) {
    press(app, "\u{1b}");
    if matches!(&app.modal, Some(Modal::Ask(q, _)) if q.ends_with("stop it?") || q.ends_with("quit anyway?")) {
        press(app, "y");
    }
}

/// A key that isn't typed, such as an arrow or page down.
pub fn key(app: &mut App, code: KeyCode) {
    app.on_key(KeyEvent::new(code, KeyModifiers::NONE));
}

/// ctrl-c, as a terminal in raw mode sends it.
pub fn ctrl_c(app: &mut App) {
    app.on_key(KeyEvent::new(KeyCode::Char('c'), KeyModifiers::CONTROL));
}

pub const LEFT: MouseEventKind = MouseEventKind::Down(MouseButton::Left);

pub fn mouse(app: &mut App, kind: MouseEventKind, (column, row): (u16, u16)) {
    app.on_mouse(MouseEvent { kind, column, row, modifiers: KeyModifiers::NONE });
}

/// The next click comes as soon after the last as a double click's does, however long the test
/// took between them (a loaded machine, a draw over Hegel's pipe): a double click is two within
/// 400 ms by the clock.
pub fn quick_again(app: &mut App) {
    app.last_click = app.last_click.take().map(|(_, row)| (Instant::now(), row));
}

/// Where `text` is drawn on a 120 by 30 screen, as the column and row to point at.
pub fn spot(app: &mut App, text: &str) -> (u16, u16) {
    spot_in(app, text, |_| Rect::new(0, 0, 120, 30))
}

/// Where `text` is drawn inside the pane `area` (as drawn on a 120 by 30 screen), to point at.
pub fn spot_in(app: &mut App, text: &str, area: impl Fn(&App) -> Rect) -> (u16, u16) {
    let s = screen(app, 120, 30);
    let r = area(app);
    for (row, line) in s.lines().enumerate().skip(r.y as usize).take(r.height as usize) {
        let inside: String = line.chars().skip(r.x as usize).take(r.width as usize).collect();
        if let Some(i) = inside.find(text) {
            return (r.x + inside[..i].chars().count() as u16, row as u16);
        }
    }
    panic!("{text:?} isn't in {r:?}:\n{s}")
}

/// `kind` (a click, the wheel) where `text` is drawn.
pub fn point(app: &mut App, kind: MouseEventKind, text: &str) {
    let at = spot(app, text);
    mouse(app, kind, at);
}

/// Run the app's background work until `done` (failing after a minute).
#[track_caller]
pub fn wait(app: &mut App, done: impl Fn(&App) -> bool) {
    waiting(app, done, None);
}

/// [`wait`], with `each` looking at the app after every message the background sends. It never
/// ticks, since a tick handles every message waiting at once: what one message shows (a step
/// running) can be gone by the next look.
#[track_caller]
pub fn watch(app: &mut App, done: impl Fn(&App) -> bool, each: &mut dyn FnMut(&App)) {
    waiting(app, done, Some(each));
}

#[track_caller]
fn waiting(app: &mut App, done: impl Fn(&App) -> bool, mut each: Option<&mut dyn FnMut(&App)>) {
    let t = Instant::now();
    while !done(app) && t.elapsed() < Duration::from_secs(60) {
        // Woken by what the background sends, and now and then for what it doesn't (playback).
        if let Ok(msg) = app.rx.recv_timeout(Duration::from_millis(5)) {
            app.handle_msg(msg);
            each.iter_mut().for_each(|each| each(app));
        }
        if each.is_none() {
            app.tick();
        }
    }
    if !done(app) {
        // Hegel keeps a failure's panic message to itself when its replays pass, so where it
        // waited is written out first.
        let (job, modal) = (app.job.as_ref().map(|j| j.label.clone()), app.modal.is_some());
        eprintln!(
            "wait at {} gave up after 60 s (job running: {job:?}, modal open: {modal})",
            std::panic::Location::caller()
        );
    }
    assert!(done(app), "timed out; last message: {:?}", last_message(app));
}

/// Wait for the outputs list open now to have its devices (listed in the background), and only
/// that: whatever else the background sends (a track opening, say) is left for later, so a test
/// can pick an output while a track still opens.
#[track_caller]
pub fn outputs_listed(app: &mut App) {
    let listing = |app: &App| app.deck.outputs.as_ref().is_some_and(|o| o.listing.is_some());
    handle_only(app, listing, |msg| matches!(msg, Msg::Outputs(..)));
    assert!(app.deck.outputs.as_ref().is_some_and(|o| o.listing.is_none()), "no outputs listed");
}

/// A gate for a slow output in a test (a Bluetooth or AirPlay device): each test has its own.
pub type Gate = (std::sync::Mutex<bool>, std::sync::Condvar);

/// The test outputs' `name`, opened once `gate` is let open (see [`let_open`]), else (after 5 s)
/// not: a player that waits for it fails rather than hangs.
pub fn open_when_let(gate: &Gate, name: Option<&str>) -> anyhow::Result<Audio> {
    let (open, cv) = gate;
    let wait = cv.wait_timeout_while(open.lock().unwrap(), Duration::from_secs(5), |open| !*open);
    if !*wait.unwrap().0 {
        anyhow::bail!("never let open");
    }
    (super::super::audio::tests::OUTPUTS.open)(name)
}

pub fn let_open(gate: &Gate) {
    *gate.0.lock().unwrap() = true;
    gate.1.notify_all();
}

/// Wait for the output asked for to open (in the background), and only that, as
/// [`outputs_listed`] does.
#[track_caller]
pub fn output_opened(app: &mut App) {
    handle_only(app, |app| app.deck.opening.is_some(), |msg| matches!(msg, Msg::Output(..)));
    assert!(app.deck.opening.is_none(), "the output picked didn't open");
}

/// Handle the background's `wanted` messages while `pending`, leaving the rest for later.
pub fn handle_only(app: &mut App, pending: impl Fn(&App) -> bool, wanted: impl Fn(&Msg) -> bool) {
    let (t, mut later) = (Instant::now(), Vec::new());
    while pending(app) && t.elapsed() < Duration::from_secs(60) {
        match app.rx.recv_timeout(Duration::from_millis(5)) {
            Ok(msg) if wanted(&msg) => app.handle_msg(msg),
            Ok(msg) => later.push(msg),
            Err(_) => {}
        }
    }
    for msg in later {
        app.sender().send(msg).unwrap();
    }
}

/// Handle the app's background messages until the vault's sets are read. Opening a drive starts
/// a read of the sets in the vault the app has then: a test that points the app at another vault
/// waits for that read first, or it can land after the other vault's and leave no sets.
pub fn read_sets(app: &mut App) {
    loop {
        let msg = app.rx.recv_timeout(Duration::from_secs(60)).expect("the sets read");
        let sets = matches!(msg, Msg::Sets(..));
        app.handle_msg(msg);
        if sets {
            return;
        }
    }
}

/// The message on the status line now ("" for none).
pub fn last_message(app: &App) -> &str {
    app.toast.as_ref().map_or("", |t| t.0.as_str())
}

/// A time that reads as just now however long the test runs after it (a loaded machine can
/// stall one for seconds between two lines): an hour ahead, its `elapsed()` is zero.
pub fn just_now() -> Instant {
    Instant::now() + Duration::from_secs(3600)
}

/// The confirmation up now, as right as it appeared: it ignores keys however long the test
/// took since.
pub fn just_shown(app: &mut App) {
    let Some(Modal::Confirm(c)) = &mut app.modal else { panic!("no confirmation") };
    c.shown = just_now();
}

/// The confirmation up now, once planned, as the plan's operation and first summary line.
#[track_caller]
pub fn confirming(app: &mut App) -> (String, String) {
    wait(app, |a| a.job.is_none());
    match &app.modal {
        Some(Modal::Confirm(c)) => (c.plan.operation().into(), c.plan.summary().first().cloned().unwrap_or_default()),
        _ => panic!("no confirmation: {}", last_message(app)),
    }
}

/// Wait for the confirmation, and let it take keys (it ignores them right as it appears).
#[track_caller]
pub fn settle(app: &mut App) {
    wait(app, |a| a.job.is_none());
    let Some(Modal::Confirm(c)) = &mut app.modal else { panic!("no confirmation: {:?}", app.toast) };
    c.shown = Instant::now() - Duration::from_secs(1);
}

/// Say yes to the confirmation, and wait for the write and the reads after it. See [`written`].
#[track_caller]
pub fn say_yes(app: &mut App) -> String {
    settle(app);
    press(app, "y");
    written(app)
}

/// Wait for the write under way and the reads after it, answering what the write said as it
/// finished: the reads can take longer than its message stays on screen.
#[track_caller]
pub fn written(app: &mut App) -> String {
    wait(app, |a| a.job.is_none());
    let said = last_message(app).to_owned();
    wait(app, read_back);
    said
}

/// Whether the app is done with a write and the reads after it: the drive read again, and the
/// check for edits to replay on it, which reads the drive's state and so mustn't overlap the
/// next write.
pub fn read_back(a: &App) -> bool {
    a.job.is_none() && a.loading.is_none() && a.loaded.as_ref().is_none_or(|l| a.replay_checked == l.generation)
}

/// Values made-up tracks' fields take, each with ties: some the same but for case or spacing,
/// some empty, some a category can't read (a key that isn't one, a date that isn't).
const ARTISTS: &[&str] = &["Daft Punk", "daft  punk ", "Floorplan", "Moodymann", "", " "];
const TITLES: &[&str] = &["Around the World", "Never Grow Old", "Pick Up", ""];
const ALBUMS: &[&str] = &["Homework", "homework", "", "Paradise"];
const GENRES: &[&str] = &["House", "Techno", "techno", "Deep House", ""];
const LABELS: &[&str] = &["Warp", "ostgut", "", "R&S"];
const KEYS: &[&str] = &["8A", "Am", "3B", "12B", "Db", "", "x"];
const BPMS: &[f64] = &[0.0, 119.99, 120.0, 124.9, 125.0, 128.0, 174.5];
const ADDED: &[&str] = &["2026-09-30", "2026-09-01", "2025-01-02", "", "2026", "abcdefg", "2026/09/30"];

/// Up to `max` made-up tracks (ids from 1), whose fields share values often enough for ties and
/// groups: now and then the same recording twice.
#[hegel::test_helper]
pub fn any_tracks(tc: &hegel::TestCase, max: usize) -> Vec<Track> {
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<u32>().max_value(max as u32));
    (1..=n)
        .map(|id| {
            tc.draw(
                loclib_model::test_util::tracks_like(track(id, "", ""))
                    .artist(strings_from(ARTISTS))
                    .title(strings_from(TITLES))
                    .album(strings_from(ALBUMS))
                    .genre(strings_from(GENRES))
                    .label(strings_from(LABELS))
                    .key(strings_from(KEYS))
                    .bpm(gs::sampled_from(BPMS))
                    .date_added(strings_from(ADDED))
                    .rating(gs::integers::<u8>().max_value(6))
                    .color(gs::optional(gs::sampled_from(&super::super::browse::COLOURS[..])))
                    .year(gs::sampled_from(&[0u16, 1997, 2014][..]))
                    .play_count(gs::integers::<u16>().max_value(3))
                    .bitrate(gs::sampled_from(&[0u32, 256, 320, 1411][..]))
                    .duration_secs(gs::sampled_from(&[300u32, 420][..]))
                    .comment(strings_from(&["", "Peak", "warm-up"])),
            )
        })
        .collect()
}

/// Any of `values`, as a `String` field of [`loclib_model::test_util::tracks_like`]'s.
pub fn strings_from(values: &'static [&'static str]) -> impl hegel::generators::PrintableGenerator<String> {
    use hegel::generators::{self as gs, Generator};
    gs::sampled_from(values).map(String::from)
}

/// Every column the library sorts by.
pub const EVERY_FIELD: [locallibrary::query::SortField; 15] = {
    use locallibrary::query::SortField::*;
    [Title, Artist, Album, Genre, Label, Key, Bpm, Rating, Color, Year, Plays, Added, Time, Bitrate, Path]
};

/// A plan for the player's dialogs, as the library hands one back: `operation`, said in
/// `summary`, with `warnings`; `noop` when applying it would change nothing. Applying it writes
/// nothing (it calls `applying`, to look around as it's applied), and reports `{}`.
#[derive(Default)]
pub struct Plan {
    pub operation: &'static str,
    pub summary: Vec<String>,
    pub warnings: Vec<String>,
    pub noop: bool,
    pub drives: Vec<locallibrary::op::Touched>,
    pub applying: Option<Box<dyn Fn() + Send + Sync>>,
}

impl locallibrary::op::AnyPlanned for Plan {
    fn id(&self) -> &str {
        "plan"
    }
    fn operation(&self) -> &'static str {
        self.operation
    }
    fn summary(&self) -> &[String] {
        &self.summary
    }
    fn warnings(&self) -> &[String] {
        &self.warnings
    }
    fn destructive(&self) -> bool {
        false
    }
    fn is_noop(&self) -> bool {
        self.noop
    }
    fn drives(&self) -> &[locallibrary::op::Touched] {
        &self.drives
    }
    fn planned_at(&self) -> chrono::DateTime<chrono::Utc> {
        loclib_model::timestamp::now()
    }
    fn to_json(&self) -> serde_json::Value {
        serde_json::json!({})
    }
    fn check(&self, _: Option<&locallibrary::Vault>) -> locallibrary::Result<()> {
        Ok(())
    }
    fn apply_json(
        &self,
        _: Option<&locallibrary::Vault>,
        _: &locallibrary::Ctx<'_>,
    ) -> locallibrary::Result<serde_json::Value> {
        if let Some(applying) = &self.applying {
            applying();
        }
        Ok(serde_json::json!({}))
    }
    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
}

/// loclib-plugin's echo plugin, which the plugin host's test plugin serves: its export format
/// renamed (`m3u` is locallibrary's), its `echo` command taking a param of each kind the player's
/// form fills in, besides the test plugin's `log` and `context`, its `playlist` operation
/// `tracks` from the selection too (which it leaves be), and a setting of each kind beside its
/// greeting.
const ECHO: &str = include_str!("../../../../../crates/loclib-plugin/examples/echo/locallibrary-plugin.json");

/// Adds the test plugin's `heard` analyzer to the echo plugin's manifest: it works out a key
/// (`tone`) and a BPM (`tempo`) from what a track's file says in JSON.
pub fn heard(manifest: &mut Value) {
    let heard = json!({
        "name": "heard", "title": "Heard", "version": "1",
        "fields": { "tone": "string", "tempo": "number" }, "roles": { "key": "tone", "bpm": "tempo" },
    });
    manifest["contributes"]["analyzers"].as_array_mut().unwrap().push(heard);
}

/// The plugins with the echo plugin among them, for this test: its manifest written in `dir` and
/// named by `LOCALLIBRARY_TEST_PLUGINS`, which the host reads once, as it's first used. Call it
/// before anything opens the palette or a menu.
pub fn echo_plugin(dir: &Path) {
    echo_plugin_with(dir, |_| {});
}

/// The echo plugin's manifest file, in the folder [`echo_plugin`] writes it in.
pub const ECHO_FILE: &str = "echo.json";

/// [`echo_plugin`], its manifest then changed by `change`.
pub fn echo_plugin_with(dir: &Path, change: impl FnOnce(&mut Value)) {
    let params = json!({"type": "object", "required": ["name"], "properties": {"name": {"type": "string", "minLength": 2, "description": "Who to greet"}, "times": {"type": "integer"}, "loud": {"type": "boolean"}, "mood": {"type": "string", "enum": ["calm", "wild"]}, "file": {"type": "string", "x-path": true}, "tags": {"type": "array", "items": {"type": "string"}}, "log": {"type": "string"}, "context": {"type": "boolean"}}});
    let operation = json!({"type": "object", "properties": {"name": {"type": "string"}, "tracks": {"type": "array", "items": {"type": "integer"}, "x-from": "selection.tracks"}}, "required": ["name"]});
    let mut manifest: Value = serde_json::from_str(ECHO).unwrap();
    manifest["contributes"]["commands"][0]["params"] = params;
    manifest["contributes"]["operations"][0]["params"] = operation;
    // Settings of each kind the player's form fills in, besides its greeting.
    let settings = manifest["contributes"]["settings"].as_array_mut().unwrap();
    settings.push(json!({ "key": "speed", "title": "How fast", "type": "number", "default": 1.5 }));
    settings.push(json!({ "key": "loud", "title": "Shout", "type": "boolean" }));
    settings.push(
        json!({ "key": "mood", "title": "Mood", "type": "enum", "choices": ["calm", "wild"], "default": "calm" }),
    );
    change(&mut manifest);
    let file = dir.join(ECHO_FILE);
    std::fs::write(&file, serde_json::to_string_pretty(&manifest).unwrap()).unwrap();
    // SAFETY: nextest runs each test in a process of its own, and this runs before the test
    // starts a thread.
    unsafe { std::env::set_var("LOCALLIBRARY_TEST_PLUGINS", &file) };
}

/// The echo plugin's manifest that [`echo_plugin`] wrote in `dir`, changed by `change`.
pub fn edit_echo(dir: &Path, change: impl FnOnce(&mut Value)) {
    let file = dir.join(ECHO_FILE);
    let mut manifest: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
    change(&mut manifest);
    std::fs::write(&file, serde_json::to_string_pretty(&manifest).unwrap()).unwrap();
}

/// `capabilities` as a manifest asks for them, each with a reason.
pub fn asking(capabilities: &[&str]) -> Vec<Value> {
    capabilities.iter().map(|c| json!({ "capability": c, "reason": "Tests need it." })).collect()
}

/// `manifest` asking for `capabilities` besides what it asks for already.
pub fn also_asking(manifest: &mut Value, capabilities: &[&str]) {
    manifest["capabilities"].as_array_mut().unwrap().extend(asking(capabilities));
}

/// An account plugin providing the `mock` account type (`read`, titled "read things"), whose
/// sign-in page is on this computer.
fn mock_accounts() -> Value {
    json!({
        "id": "mock-accounts",
        "name": "Mock accounts",
        "version": "0.1.0",
        "protocol": "^0.3",
        "contributes": { "account_types": [{
            "type": "mock",
            "title": "Mock",
            "authorize_url": "http://127.0.0.1:9/authorize",
            "token_url": "http://127.0.0.1:9/token",
            "client_id": "locallibrary-test",
            "whoami": { "url": "http://127.0.0.1:9/userinfo", "subject": "/sub", "name": "/email" },
            "scopes": { "read": {
                "title": "read things",
                "asks": ["read"],
                "requests": [{ "method": "GET", "url": "http://127.0.0.1:9/r/*" }],
            } },
        }] },
    })
}

/// The echo plugin [`echo_plugin`] wrote in `dir` asking for a `mock` account, which the account
/// plugin [`mock_accounts`] (written beside it) provides, its sign-in page on this computer,
/// which only tests' plugin hosts reach: signing in fails before anything is opened. Its secrets
/// are kept in files.
pub fn echo_account(dir: &Path) {
    edit_echo(dir, |m| {
        // First in the list, whatever a test asks for after it.
        m["capabilities"].as_array_mut().unwrap().insert(0, asking(&["net:127.0.0.1"]).remove(0));
        m["accounts"] = json!([{ "type": "mock", "scopes": ["read"], "reason": "Tests" }]);
    });
    let mock = dir.join("mock-accounts.json");
    std::fs::write(&mock, mock_accounts().to_string()).unwrap();
    // SAFETY: as in `echo_plugin`.
    unsafe {
        std::env::set_var("LOCALLIBRARY_TEST_PLUGINS", std::env::join_paths([dir.join(ECHO_FILE), mock]).unwrap());
        std::env::set_var("LOCALLIBRARY_SESSION_STORE", "file");
    }
}

/// An account plugin providing the `mock-keys` account type, signed in to with an access and a
/// secret key that don't say whose they are, got at a page on this computer.
fn keys_accounts_manifest() -> Value {
    json!({
        "id": "keys-accounts",
        "name": "Keys accounts",
        "version": "0.1.0",
        "protocol": "^0.3",
        "contributes": { "account_types": [{
            "type": "mock-keys",
            "title": "Mock keys",
            "kind": "keys",
            "keys_url": "http://127.0.0.1:9/keys",
            "authorization": "LOW {access}:{secret}",
            "keys": { "access": { "title": "Access key" }, "secret": { "title": "Secret key" } },
            "scopes": { "read": { "title": "read things", "requests": [{ "method": "GET", "url": "http://127.0.0.1:9/r/*" }] } },
        }] },
    })
}

/// [`plugins_once`]'s plugins, and [`keys_accounts_manifest`] written beside them, for this test's
/// process (the first call sets it up). Call it before anything opens the palette or a menu.
pub fn keys_accounts() {
    static DONE: std::sync::Once = std::sync::Once::new();
    DONE.call_once(|| {
        let file = plugins_once().join("keys-accounts.json");
        std::fs::write(&file, keys_accounts_manifest().to_string()).unwrap();
        let listed = std::env::var_os("LOCALLIBRARY_TEST_PLUGINS").unwrap();
        let all: Vec<PathBuf> = std::env::split_paths(&listed).chain([file]).collect();
        // SAFETY: as in `echo_plugin`.
        unsafe { std::env::set_var("LOCALLIBRARY_TEST_PLUGINS", std::env::join_paths(all).unwrap()) };
    });
}

/// The drives in `dir` taken for mounted ones, for this test: a plugin finds the drive it's
/// given by its name among those (the echo plugin's exporter reads the drive). Call it before the
/// app starts.
pub fn mounted(dir: &Path) {
    // SAFETY: as in `echo_plugin`.
    unsafe { std::env::set_var("LOCALLIBRARY_VOLUMES", dir) };
}

/// No drive counts as mounted unless a test says so ([`mounted`]), and rekordbox has no collection
/// on this computer: the Profile view reads every one it finds, in the background, and a real one
/// takes seconds and goes on being read after the test case that asked.
pub fn no_drives_or_collection() {
    for (name, none) in [("LOCALLIBRARY_VOLUMES", ""), ("LOCALLIBRARY_MASTERDB", "no-rekordbox/master.db")] {
        if std::env::var_os(name).is_none() {
            // SAFETY: as in `echo_plugin`: this is the process's first app, so none of its workers runs.
            unsafe { std::env::set_var(name, none) };
        }
    }
}

/// The folder a property test's drives are mounted in, with the echo plugin's manifest beside
/// them: set up as the first case starts, for every case after it (the host reads its plugins
/// once a process, and the environment is best set before any thread runs).
pub fn plugins_once() -> &'static Path {
    plugins_once_with(|_| {})
}

/// [`plugins_once`], the echo plugin's manifest changed by `change` for this test's process (the
/// first call sets it up).
pub fn plugins_once_with(change: fn(&mut Value)) -> &'static Path {
    static DIR: std::sync::OnceLock<TempDir> = std::sync::OnceLock::new();
    DIR.get_or_init(|| {
        let dir = tempfile::tempdir().unwrap();
        echo_plugin(dir.path());
        edit_echo(dir.path(), change);
        echo_account(dir.path());
        mounted(dir.path());
        dir
    })
    .path()
}

/// A demo drive plugged in (see [`plugins_once`]) for one case, named for it alone, and taken out
/// again when it's dropped.
pub struct Plugged(pub PathBuf);

pub fn plugged() -> Plugged {
    static CASES: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = CASES.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    Plugged(demo_drive_in(plugins_once(), &format!("DEMO{n}")))
}

impl Drop for Plugged {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Signed in as @dj.example.com, for a long while yet.
#[cfg(feature = "account")]
pub fn signed_in() -> locallibrary::api::AccountInfo {
    serde_json::from_value(serde_json::json!({
        "did": "did:plc:abc",
        "handle": "dj.example.com",
        "pds": "https://pds.example",
        "auth_server": "https://pds.example",
        "scopes": ["atproto"],
        "signed_in_at": "2026-01-05T12:00:00Z",
        "sign_in_again_by": "2099-01-01T00:00:00Z",
        "access_expires_at": null,
        "client": { "kind": "hosted", "client_id": "https://example.com/client.json" },
        "storage": "file"
    }))
    .unwrap()
}

/// Publishing to an account on in `app`'s vault, as the website said when last asked, so flag
/// checks ask nothing. Without the account (no flag is on then) it changes nothing.
pub fn publishing_on(app: &mut App) {
    locallibrary::Vault::open_or_init(&app.vault_root).unwrap();
    locallibrary::testing::flags_answered(&app.vault_root, &[locallibrary::flags::keys::ATMOSPHERE_PUBLISHING]);
    app.known = crate::gates::Known::read(&app.vault_root);
}
