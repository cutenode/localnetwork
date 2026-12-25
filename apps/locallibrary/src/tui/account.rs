//! The Atmosphere account in the Profile view: the bar at its top says who's signed in, and
//! signing in (by name in `:` or the view's `e` menu) asks for the handle; signed in, the same
//! asks whether to sign out, or, once its session is about to end or has, signs it in again.
//! Signing in and out run on threads, which report back as [`AccountEvent`]s. Signing in asks to
//! publish the player's keys too, and loads the account's.

use std::path::Path;

use locallibrary::api::{self, AccountInfo, Client};
use locallibrary::atmosphere;
use locallibrary::error::Reason;
use locallibrary::progress::{CancelToken, Ctx, NoProgress};
use ratatui::crossterm::event::KeyEvent;
use ratatui::text::{Line, Span};

use super::app::{App, Level, Msg, edit_line, typed_tail};
use super::edits::Modal;
use super::icons;
use super::keymap::{self, Act, Scope, dialogs};
use super::profile::PROFILE;
use super::theme::{self, bold, dim, fg};
use super::ui::key_says;

/// News about the Atmosphere account, from the threads that sign in and out.
pub enum AccountEvent {
    /// The browser was sent to the account's server.
    /// `local_app`: signing in as the development client (locallibrary's document isn't online).
    Started { server: String, url: String, opened: bool, local_app: bool },
    /// Signing in or out finished (or stopped).
    Done { message: String, error: bool },
}

/// Signing in or out, while it happens.
enum SignIn {
    /// Typing the handle.
    Typing(String),
    /// Finding the account's server.
    Starting(CancelToken),
    /// Waiting for the browser.
    Waiting {
        server: String,
        url: String,
        opened: bool,
        local_app: bool,
        cancel: CancelToken,
    },
    SigningOut,
}

/// Who's signed in, and signing in or out while it happens.
#[derive(Default)]
pub struct Account {
    /// The signed-in Atmosphere account, as saved.
    pub info: Option<AccountInfo>,
    last_handle: Option<String>,
    sign_in: Option<SignIn>,
}

impl Account {
    /// Read who's signed in from the vault folder (no network).
    pub fn load(&mut self, vault_root: &Path) {
        let status = api::account_status(vault_root).ok();
        (self.info, self.last_handle) = status.map(|s| (s.account, s.last_handle)).unwrap_or_default();
    }

    /// Whether an account is signed in.
    pub fn signed_in(&self) -> bool {
        self.info.is_some()
    }

    /// Who's signed in, as their server reports them.
    pub fn handle(&self) -> Option<&str> {
        self.info.as_ref()?.handle.as_deref()
    }

    /// Whether signing in or out is under way (the status line spins).
    pub fn busy(&self) -> bool {
        matches!(self.sign_in, Some(SignIn::Starting(_) | SignIn::Waiting { .. } | SignIn::SigningOut))
    }

    /// Stop signing in, if that's what's under way: signing out just finishes. Returns whether
    /// it was.
    pub fn stop(&mut self) -> bool {
        match &self.sign_in {
            Some(SignIn::Starting(cancel) | SignIn::Waiting { cancel, .. }) => {
                cancel.cancel();
                true
            }
            _ => false,
        }
    }

    /// What signing in or out is called now: what the actions menu offers.
    pub fn action(&self) -> String {
        if matches!(self.sign_in, Some(SignIn::Waiting { .. })) {
            return "copy the sign-in link".into();
        }
        match &self.info {
            Some(a) if a.due_soon(loclib_model::timestamp::now()) => format!("sign in again as {}", a.name()),
            Some(a) => format!("sign out of {}", a.name()),
            None => "sign in…".into(),
        }
    }

    /// Signing out, offered beside signing in again while that's what [`Account::action`] does:
    /// in the session's last days, or once it has ended.
    pub fn sign_out_too(&self) -> Option<String> {
        let a = self.info.as_ref().filter(|a| a.due_soon(loclib_model::timestamp::now()) && self.sign_in.is_none())?;
        Some(format!("sign out of {}", a.name()))
    }

    /// Whether a handle is being typed.
    pub fn typing(&self) -> bool {
        matches!(self.sign_in, Some(SignIn::Typing(_)))
    }

    /// Put away the handle being typed, as esc does (signing in already under way goes on).
    pub fn stop_typing(&mut self) {
        if self.typing() {
            self.sign_in = None;
        }
    }

    /// The bar at the top of the view.
    pub fn line(&self, width: u16) -> Line<'static> {
        // Each key set off by two spaces, then what it does there.
        let key =
            |scopes: &[Scope], act, says: &str| [vec![Span::raw("  ")], key_says(scopes, act, says, dim())].concat();
        // Signing in or out is in the view's actions menu, or on a key of its own.
        let account =
            keymap::key_name(&PROFILE, Act::ProfileAccount).or_else(|| keymap::key_name(&PROFILE, Act::PaneActions));
        let account_key = |says: &str| match &account {
            Some(k) => {
                vec![Span::raw("  "), Span::styled(k.clone(), theme::key()), Span::styled(format!(" {says}"), dim())]
            }
            None => vec![Span::styled(format!("  {says} in :"), dim())],
        };
        match (&self.sign_in, &self.info) {
            (Some(SignIn::Typing(text)), _) => Line::from(
                [
                    vec![
                        Span::styled(" Atmosphere handle or server: ", bold(theme::current().info)),
                        Span::styled(
                            typed_tail(text, (width as usize).saturating_sub(31)).to_string(),
                            bold(theme::current().text),
                        ),
                        Span::styled(icons::CURSOR.get(), fg(theme::current().accent)),
                    ],
                    key(&dialogs::PROMPT, Act::Activate, " sign in"),
                    key(&dialogs::PROMPT, Act::Escape, " cancel"),
                ]
                .concat(),
            ),
            (Some(SignIn::Starting(_)), _) => Line::from(
                [
                    vec![Span::styled(
                        format!(" {} Finding your account's server…", icons::BUSY.get()),
                        fg(theme::current().info),
                    )],
                    key(&PROFILE, Act::Escape, " stop"),
                ]
                .concat(),
            ),
            // The link is too long for the bar: the key copies it, for a browser that opened it out
            // of sight or didn't open at all.
            (Some(SignIn::Waiting { server, opened, local_app, .. }), _) => {
                let info = fg(theme::current().info);
                let (says, at) = if *opened {
                    ("Approve in your browser", "at")
                } else {
                    ("The browser didn't open the sign-in page", "for")
                };
                let mut parts = vec![
                    (Span::styled(format!(" {} {says}", icons::BUSY.get()), info), None),
                    (Span::styled(format!(" {at} {}", crate::account_cmd::host(server)), info), Some(1)),
                ];
                if *local_app {
                    parts.push((Span::styled(" as a local development app", dim()), Some(0)));
                }
                let keys = [account_key("copy link"), key(&PROFILE, Act::Escape, " stop")].concat();
                parts.extend(keys.into_iter().map(|s| (s, None)));
                fitted(parts, width)
            }
            (Some(SignIn::SigningOut), _) => {
                Line::styled(format!(" {} Signing out…", icons::BUSY.get()), fg(theme::current().info))
            }
            (None, Some(a)) => {
                let mut parts = vec![
                    (Span::styled(icons::DOT.padded(), fg(theme::current().good)), None),
                    (Span::styled("Atmosphere account ", dim()), Some(1)),
                    (Span::styled(a.name(), bold(theme::current().text)), None),
                ];
                if a.client == Client::Loopback {
                    parts.push((Span::styled(" as the development client", dim()), Some(0)));
                }
                // When the session ends, only once it's close; then the key signs in again.
                let warning = fg(theme::current().warning);
                let now = loclib_model::timestamp::now();
                if a.expired(now) {
                    parts.push((Span::styled(" · session ended", warning), None));
                } else if a.due_soon(now) {
                    let by = crate::tui::ui::shown_time(a.sign_in_again_by, "%Y-%m-%d");
                    let left = match a.days_left(now) {
                        0 => "today".to_string(),
                        days => crate::output::plural(days as usize, "day"),
                    };
                    parts.push((Span::styled(format!(" · session ends {by}"), warning), None));
                    parts.push((Span::styled(format!(" ({left})"), warning), Some(2)));
                }
                let says = if a.due_soon(now) { "sign in again" } else { "sign out" };
                parts.extend(account_key(says).into_iter().map(|s| (s, None)));
                fitted(parts, width)
            }
            (None, None) => Line::from(
                [
                    vec![Span::styled(format!(" {} Not signed in", icons::RING.get()), dim())],
                    account_key(
                        "sign in with your Atmosphere account (the one for Bluesky and other AT Protocol apps)",
                    ),
                ]
                .concat(),
            ),
        }
    }
}

/// `parts` on one line of `width` columns: while they don't fit, the part ranked lowest goes
/// first, and a part ranked `None` (what it says, and its keys) always stays.
fn fitted(mut parts: Vec<(Span<'static>, Option<u8>)>, width: u16) -> Line<'static> {
    let wide = |parts: &[(Span, Option<u8>)]| parts.iter().map(|(s, _)| s.width()).sum::<usize>();
    while wide(&parts) > width as usize
        && let Some((_, i)) = parts.iter().enumerate().filter_map(|(i, (_, rank))| Some(((*rank)?, i))).min()
    {
        parts.remove(i);
    }
    Line::from(parts.into_iter().map(|(s, _)| s).collect::<Vec<_>>())
}

/// Keys the account takes before the Profile view's own: typing a handle takes every key until
/// enter or esc, and esc stops a sign-in under way. Returns whether the key was used.
pub fn on_input(app: &mut App, key: KeyEvent) -> bool {
    let t = &mut app.profile.account;
    if let Some(SignIn::Typing(text)) = &mut t.sign_in {
        match keymap::dialog_act(&dialogs::PROMPT, &key) {
            Some(Act::Escape) => t.sign_in = None,
            Some(Act::Activate) => {
                let input = text.trim().to_string();
                if input.is_empty() {
                    app.toast("type your handle (alice.bsky.social) or your server (https://…)", Level::Info);
                } else {
                    // Typing a handle only starts signed out (`press`), so there's no session whose
                    // scopes to keep.
                    let scopes = atmosphere::player_scopes();
                    start_sign_in(app, api::AccountLoginRequest { handle: Some(input), scopes, ..Default::default() });
                }
            }
            _ => {
                edit_line(text, key);
            }
        }
        return true;
    }
    match (keymap::dialog_act(&dialogs::PROMPT, &key), &t.sign_in) {
        (Some(Act::Escape), Some(SignIn::Starting(cancel) | SignIn::Waiting { cancel, .. })) => {
            cancel.cancel();
            true
        }
        _ => false,
    }
}

/// Sign in/out: sign in (type the handle); signed in, asks whether to sign out, or signs in again
/// once the session is about to end or has.
pub fn press(app: &mut App) {
    let t = &mut app.profile.account;
    if let Some(SignIn::Waiting { url, .. }) = &t.sign_in {
        let url = url.clone();
        let copied = locallibrary::opener::copy_url(&url);
        copy_link(app, url, copied);
        return;
    }
    // Signing in or out already.
    if t.sign_in.is_some() {
        return;
    }
    let Some(a) = t.info.clone() else {
        t.sign_in = Some(SignIn::Typing(t.last_handle.clone().unwrap_or_default()));
        return;
    };
    if a.due_soon(loclib_model::timestamp::now()) {
        start_sign_in(app, crate::account_cmd::again_request(&a, &[]));
        return;
    }
    sign_out(app);
}

/// Ask whether to sign out of the account signed in: what sign in/out does signed in, and what
/// "sign out of @handle" does beside signing in again near the session's end.
pub fn sign_out(app: &mut App) {
    let Some(a) = &app.profile.account.info else { return };
    let question = format!("Sign out of {}?", a.name());
    app.modal = Some(Modal::Ask(question, Box::new(start_sign_out)));
}

/// Say the sign-in link was put on the clipboard. When the system's clipboard program couldn't
/// take it, it's sent to the terminal's clipboard (OSC 52, which most terminals take, over SSH
/// too), and since that can't be checked, a panel says how to sign in from a terminal instead,
/// where the link is printed whole to open or select. The panel never shows the link itself: a
/// bordered panel would break it across lines.
fn copy_link(app: &mut App, url: String, copied: locallibrary::Result<()>) {
    use super::drives::{Report, Tone};
    let Err(e) = copied else {
        app.toast("copied the sign-in link: paste it into just one browser", Level::Info);
        return;
    };
    {
        use std::io::Write;
        let mut out = std::io::stdout();
        let _ = out.write_all(osc52(&url).as_bytes()).and_then(|()| out.flush());
    }
    let login = super::cli::command_line("account login --no-browser", None, &app.vault_root);
    let lines = vec![
        (Tone::Text, format!("It couldn't go on the clipboard ({e}), so it was sent to the terminal's.")),
        (Tone::Text, "Paste it into just one browser.".to_string()),
        (Tone::Text, String::new()),
        (Tone::Text, "If nothing pastes, stop this sign-in (esc twice), then in a terminal run:".to_string()),
        (Tone::Row, login),
        (Tone::Faint, "It prints the link for the terminal to open or select.".into()),
    ];
    app.modal = Some(Modal::Report(Report { title: "Sign-in link".into(), lines, scroll: 0 }));
}

/// The escape sequence that puts `text` on the terminal's clipboard (OSC 52).
fn osc52(text: &str) -> String {
    use base64::Engine;
    format!("\x1b]52;c;{}\x07", base64::engine::general_purpose::STANDARD.encode(text))
}

fn start_sign_in(app: &mut App, req: api::AccountLoginRequest) {
    let root = app.vault_root.clone();
    let cancel = CancelToken::new();
    app.profile.account.sign_in = Some(SignIn::Starting(cancel.clone()));
    let started = app.profile.tx.clone();
    let job = move || {
        let start = match api::account_login_begin(&root, &req) {
            Ok(s) => s,
            // The player takes no `--session-file`: the setting does it.
            Err(e) if e.reason() == Some(Reason::NoKeychain) => {
                return done(format!("{e}: start locallibrary with LOCALLIBRARY_SESSION_STORE=file"), true);
            }
            Err(e) => return done(e.to_string(), true),
        };
        if cancel.is_cancelled() {
            api::account_login_cancel(&api::AccountLoginCancel { id: start.id });
            return done("sign-in stopped".into(), false);
        }
        let opened = locallibrary::opener::open_url(&start.url).is_ok();
        let local_app = start.note.is_some();
        let _ = started.send(Msg::Account(AccountEvent::Started {
            server: start.server,
            url: start.url,
            opened,
            local_app,
        }));
        let progress = NoProgress;
        let ctx = Ctx::new(&progress, cancel);
        let finish = api::AccountLoginFinish { id: start.id, timeout_secs: None };
        match api::account_login_finish(&finish, &ctx) {
            Ok(info) => done(format!("signed in with your Atmosphere account as {}", info.name()), false),
            Err(locallibrary::Error::Cancelled) => done("sign-in stopped".into(), false),
            Err(e) => done(e.to_string(), true),
        }
    };
    super::app::worker(app.profile.tx.clone(), job, |e| done(e, true));
}

/// What a sign-in or sign-out came to.
fn done(message: String, error: bool) -> Msg {
    Msg::Account(AccountEvent::Done { message, error })
}

fn start_sign_out(app: &mut App) {
    let root = app.vault_root.clone();
    app.profile.account.sign_in = Some(SignIn::SigningOut);
    let job = move || {
        let (message, error) = match api::account_logout(&root) {
            Ok(r) => {
                let said = match (r.account, r.revoked) {
                    (Some(a), true) => format!("signed out of {}", a.name()),
                    (Some(a), false) => {
                        format!("signed out of {} on this computer; the server couldn't be told", a.name())
                    }
                    (None, _) => "not signed in".into(),
                };
                match r.left_behind {
                    Some(why) => (
                        format!(
                            "{said}; its secrets are still here ({why}): `locallibrary account logout` tries again"
                        ),
                        true,
                    ),
                    None => (said, false),
                }
            }
            Err(e) => (e.to_string(), true),
        };
        done(message, error)
    };
    super::app::worker(app.profile.tx.clone(), job, |e| done(e, true));
}

/// A message from a sign-in or sign-out thread.
pub fn on_event(app: &mut App, e: AccountEvent) {
    let t = &mut app.profile.account;
    match e {
        AccountEvent::Started { server, url, opened, local_app } => {
            if let Some(SignIn::Starting(cancel)) = t.sign_in.take() {
                t.sign_in = Some(SignIn::Waiting { server, url, opened, local_app, cancel });
            }
        }
        AccountEvent::Done { message, error } => {
            let signing_in = matches!(t.sign_in, Some(SignIn::Waiting { .. } | SignIn::Starting(_)));
            t.sign_in = None;
            t.load(&app.vault_root);
            app.toast(message, if error { Level::Error } else { Level::Info });
            if signing_in && !error && app.profile.account.info.is_some() {
                app.keys_after_sign_in();
            }
        }
    }
}

#[cfg(test)]
mod tests;
