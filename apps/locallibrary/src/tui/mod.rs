//! `locallibrary tui`: browse drives, play tracks with their rekordbox waveforms, and watch the
//! vault, in the terminal.

// Without the `account` feature, a stand-in that says there's no account.
#[cfg_attr(not(feature = "account"), path = "account_off.rs")]
mod account;
mod app;
mod art;
mod audio;
mod browse;
mod choices;
mod cli;
mod cue_saves;
mod deck;
mod docs;
mod drives;
mod edits;
mod first_run;
mod form;
mod frames;
mod grid_edit;
mod icons;
mod jobs;
mod keybinds;
mod keymap;
mod keys;
mod looks;
mod mix;
mod mytags;
mod palette;
mod players;
mod plugins;
mod prepare;
mod profile;
#[cfg(test)]
mod props;
mod queue_picks;
#[cfg(test)]
mod screens;
mod settings;
mod state;
mod stderr;
mod terminal;
mod theme;
mod tonight;
mod transitions;
mod ui;

use std::io::{IsTerminal, Stdout, Write, stdout};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::time::Duration;

use anyhow::Result;
use ratatui::backend::CrosstermBackend;
use ratatui::crossterm::event::{
    self, DisableMouseCapture, EnableMouseCapture, Event, KeyEventKind, KeyboardEnhancementFlags,
    PopKeyboardEnhancementFlags, PushKeyboardEnhancementFlags,
};
use ratatui::crossterm::execute;
use ratatui::crossterm::terminal::{
    BeginSynchronizedUpdate, EndSynchronizedUpdate, EnterAlternateScreen, enable_raw_mode,
    supports_keyboard_enhancement,
};

use self::app::App;
use self::keymap::Modifiers;

/// Run the player. `vault_root` is the vault's directory, where the player also remembers what
/// it was showing (see `state.rs`).
pub fn run(vault_root: PathBuf, drive: Option<String>) -> Result<()> {
    theme::init();
    icons::init();
    on_panic();
    // Beside the player's own start, which is as long as the terminal takes to answer anyway.
    let on_terminal = std::io::stdin().is_terminal() && stdout().is_terminal() && !theme::plain();
    let tier_forced = theme::tier_forced();
    let asked = std::thread::spawn(move || terminal::probe(on_terminal, tier_forced));
    // Open the audio device before taking over the screen: some backends print while starting.
    let mut app = App::new(vault_root, drive);
    // rekordbox's collection on this computer, as a source beside the drives. Looked for here,
    // not in `App::new`: tests mustn't find the collection of the computer they run on.
    app.collection_db = loclib_rekordbox_db::masterdb::default_path().filter(|p| p.is_file());
    // Plugins' logs would draw over the screen: they go to the messages (in `:`) while it runs.
    crate::plugins::log_to(Some(app.plugin_log()));
    crate::plugins::events::notices_to(Some(app.plugin_notices()));
    crate::plugins::ask_to(Some(app.plugin_asker()));
    app.start_plugins();
    app.load_keybinds();
    app.warn_signing_out();
    let answers = asked.join().unwrap_or_default();
    theme::answered(&answers);
    app.expect_late(&answers);
    app.sixel = answers.sixel;
    // (Not `ratatui::init`, whose panic hook would put the screen back for a worker's panic.)
    enable_raw_mode()?;
    execute!(stdout(), EnterAlternateScreen)?;
    enhance_keys(on_terminal);
    let mut terminal = ratatui::Terminal::new(CrosstermBackend::new(FrameWriter::new(stdout())))?;
    // What's written to stderr (alsa-lib's, with no sound card) would draw over the screen too.
    let log = app.plugin_log();
    stderr::capture(move |line| log("stderr", line));
    let _ = execute!(stdout(), EnableMouseCapture);
    SIGNAL.store(RUNNING, Ordering::Relaxed);
    let result = event_loop(&mut terminal, &mut app);
    put_back_input();
    ratatui::restore();
    stderr::restore();
    crate::plugins::log_to(None);
    crate::plugins::events::notices_to(None);
    crate::plugins::ask_to(None);
    SIGNAL.store(IDLE, Ordering::Relaxed);
    // The loop also ends when the terminal goes away mid-write: the write still finishes.
    app.finish_write();
    app.save_state();
    if let Some(m) = &app.exit_message {
        eprintln!("{m}");
    }
    result
}

/// Keyboard enhancement is on, so it's turned off as the player ends or crashes.
static ENHANCED: AtomicBool = AtomicBool::new(false);

/// Where the terminal can tell more keys apart (kitty's keyboard protocol), ask it to: then cmd
/// comes through on macOS, and mod is cmd. The modifiers are held as they then work.
fn enhance_keys(on_terminal: bool) {
    let flags = PushKeyboardEnhancementFlags(KeyboardEnhancementFlags::DISAMBIGUATE_ESCAPE_CODES);
    let enhanced = on_terminal && supports_keyboard_enhancement().unwrap_or(false) && execute!(stdout(), flags).is_ok();
    ENHANCED.store(enhanced, Ordering::Relaxed);
    let mac = cfg!(target_os = "macos");
    keymap::effective::hold(Modifiers { mac, cmd: mac && enhanced, option: false });
}

/// The mouse and the keyboard back as the terminal had them before the player.
fn put_back_input() {
    let _ = execute!(stdout(), DisableMouseCapture);
    if ENHANCED.swap(false, Ordering::Relaxed) {
        let _ = execute!(stdout(), PopKeyboardEnhancementFlags);
    }
}

/// A panic on the UI thread ends the player: the screen is put back before the message prints.
/// One on a worker leaves the screen to the UI, which keeps running and says what went wrong
/// (see `app::caught`). Installed before any worker starts, so the quiet hook the library sets
/// on its first PDB parse goes over this one, and the panics it catches stay quiet.
fn on_panic() {
    let ui = std::thread::current().id();
    let hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        if std::thread::current().id() == ui {
            put_back_input();
            ratatui::restore();
            stderr::restore();
            hook(info);
        } else {
            app::note_panic(info);
        }
    }));
}

/// Where a signal goes (Ctrl-C, SIGTERM, or SIGHUP as the terminal closes): to the CLI's handler,
/// or while the player runs, to the player (see [`signal`]).
static SIGNAL: AtomicU8 = AtomicU8::new(IDLE);
const IDLE: u8 = 0;
const RUNNING: u8 = 1;
const SIGNALLED: u8 = 2;

/// A signal, from the CLI's handler: true when it's the player's, which then quits as ctrl-c does
/// (a drive write under way gets to finish and the state is saved) and puts the terminal back.
/// The handler's own way (a message, then exiting on a second signal) would write over the
/// screen and leave the terminal raw.
pub fn signal() -> bool {
    matches!(SIGNAL.compare_exchange(RUNNING, SIGNALLED, Ordering::Relaxed, Ordering::Relaxed), Ok(_) | Err(SIGNALLED))
}

/// Quit, once signalled.
fn on_signal(app: &mut App) {
    if SIGNAL.compare_exchange(SIGNALLED, RUNNING, Ordering::Relaxed, Ordering::Relaxed).is_ok() {
        app.request_quit();
    }
}

/// A frame the terminal shows all at once (those that don't know the sequence ignore it).
fn draw_synchronized<B>(terminal: &mut ratatui::Terminal<B>, app: &mut App) -> Result<()>
where
    B: ratatui::backend::Backend + Write,
    B::Error: Send + Sync + 'static,
{
    execute!(terminal.backend_mut(), BeginSynchronizedUpdate)?;
    draw_frame(terminal, app)?;
    execute!(terminal.backend_mut(), EndSynchronizedUpdate)?;
    Ok(())
}

/// Where the player's frames are written: from a synchronized update's start to its end, flushes
/// wait, and then the whole frame goes out in one write. Terminal doesn't wait for the end: it
/// showed each of a frame's flushes as it came, with the cursor at the end of the frame's last
/// change before the move to the row with focus, and VoiceOver read that change out (the footer's
/// new hints, after the first key) in place of the row.
struct FrameWriter<W> {
    out: W,
    frame: Vec<u8>,
    held: bool,
}

/// `BeginSynchronizedUpdate` and `EndSynchronizedUpdate`, as crossterm writes them: each in one go.
const FRAME_START: &[u8] = b"\x1b[?2026h";
const FRAME_END: &[u8] = b"\x1b[?2026l";

impl<W: Write> FrameWriter<W> {
    const fn new(out: W) -> Self {
        Self { out, frame: Vec::new(), held: false }
    }
}

impl<W: Write> Write for FrameWriter<W> {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.held |= bytes == FRAME_START;
        if !self.held {
            return self.out.write(bytes);
        }
        self.frame.extend_from_slice(bytes);
        if bytes == FRAME_END {
            self.held = false;
            let sent = self.out.write_all(&self.frame);
            // Kept for the next frame, so a frame doesn't allocate it again.
            self.frame.clear();
            sent?;
        }
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        if self.held { Ok(()) } else { self.out.flush() }
    }
}

/// A frame, then the terminal's cursor (still hidden) at the start of the row with focus. A
/// screen reader (VoiceOver in Terminal) reads the line the cursor is on, and left where the
/// frame's last change was, that was the status row's count and free space, never the row.
fn draw_frame<B>(terminal: &mut ratatui::Terminal<B>, app: &mut App) -> Result<()>
where
    B: ratatui::backend::Backend,
    B::Error: Send + Sync + 'static,
{
    terminal.draw(|f| ui::draw(f, app))?;
    if let Some(at) = app.areas.focus {
        terminal.set_cursor_position(at)?;
    }
    Ok(())
}

fn event_loop(terminal: &mut ratatui::Terminal<CrosstermBackend<FrameWriter<Stdout>>>, app: &mut App) -> Result<()> {
    while !app.quit {
        on_signal(app);
        app.tick();
        draw_synchronized(terminal, app)?;
        // ~60 fps while something moves (unless asked for less motion), otherwise just often
        // enough for clocks and hot-plugging.
        let fast = app.animating() && !theme::reduced_motion();
        let timeout = if fast { Duration::from_millis(16) } else { Duration::from_millis(250) };
        if event::poll(timeout)? {
            // Handle everything that queued up before drawing again.
            loop {
                match event::read()? {
                    Event::Key(k) if k.kind != KeyEventKind::Release => app.on_key(k),
                    Event::Mouse(m) => app.on_mouse(m),
                    _ => {}
                }
                if app.quit || !event::poll(Duration::ZERO)? {
                    break;
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
