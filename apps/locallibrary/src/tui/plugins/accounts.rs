//! Accounts in the player: signing in to an account of each type the account plugins provide (in
//! the browser, or with keys, see [`super::keys`]), and out of each the vault keeps, from the
//! palette beside the plugins' settings, and a warning as it starts of each that signs itself out
//! within `WARN_DAYS`. Each runs in the background: nothing here reads the keychain or reaches a
//! service while the player draws.

use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;
use std::sync::mpsc::Sender;
use std::time::Duration;

use locallibrary::Vault;
use locallibrary::plugin::{Account, AccountSignIn, AccountSignedIn, Plugins};
use locallibrary::progress::Ctx;
use loclib_plugin::{Manifest, a_or_an};

use super::keys::entered_keys;
use crate::tui::app::{App, Level, Msg};
use crate::tui::keymap::Act;
use crate::tui::palette::Item;

/// How long the browser is waited for, as `account TYPE sign-in` waits by default.
pub(super) const BROWSER_WAIT: Duration = Duration::from_secs(300);

/// Signing in to an account of each type the account plugin `m` provides.
pub(super) fn sign_in_items(m: &'static Manifest) -> Vec<(Act, Item)> {
    let types = m.contributes.account_types.iter();
    let item = |title| Item::new(format!("sign in to {} account…", a_or_an(title)), &m.name);
    types.map(|t| (Act::AccountSignIn(&t.name, &m.id), item(&t.title))).collect()
}

/// Signing out of each account the vault at `vault_root` keeps.
pub(super) fn sign_out_items(plugins: &Plugins, vault_root: &Path) -> Vec<(Act, Item)> {
    let Ok(Some(vault)) = Vault::open_existing(vault_root) else { return Vec::new() };
    let kept = plugins.kept_accounts(&vault).unwrap_or_default();
    let item = |a: &Account| Item::new(format!("sign out of {}", a.name), title(plugins, a));
    kept.iter().map(|a| (Act::AccountSignOut(mark(a)), item(a))).collect()
}

/// What `a` is, as the palette says it: its type's title and `account`.
fn title(plugins: &Plugins, a: &Account) -> String {
    let types = plugins.manifest(&a.plugin).map(|m| m.contributes.account_types.as_slice()).unwrap_or_default();
    let title = types.iter().find(|t| t.name == a.kind).map_or(a.kind.as_str(), |t| &t.title);
    format!("{title} account")
}

/// What the palette names `a` by: its account plugin and subject, hashed, so a palette open as
/// accounts come and go still signs out of the one picked.
fn mark(a: &Account) -> u64 {
    let mut h = DefaultHasher::new();
    (&a.plugin, &a.subject).hash(&mut h);
    h.finish()
}

/// Opens `url` in the browser to sign in, or shows it when it can't be.
pub(super) fn open(url: &str, show: &dyn Fn(crate::tui::edits::Done)) {
    if let Some(link) = unopened(url) {
        show(Box::new(move |app: &mut App| app.toast(link, Level::Info)));
    }
}

/// Opens `url` in the browser to sign in: what to show instead, when it can't be.
pub(super) fn unopened(url: &str) -> Option<String> {
    locallibrary::opener::open_url(url).is_err().then(|| format!("open this in your browser to sign in: {url}"))
}

/// Finishes the sign-in `start` began, off the UI thread: once the browser comes back from the
/// service's sign-in page (opened, or its link shown with `show`), or with the keys entered in
/// the form asked for over `tx` (see [`entered_keys`]). The form closed, the sign-in is over.
/// Signed in, what plugins had of the account before it was signed out is asked about (see
/// [`super::restoring`]).
pub(super) fn finish_sign_in(
    plugins: &Plugins,
    start: &AccountSignIn,
    tx: &Sender<Msg>,
    ctx: &Ctx<'_>,
    show: &dyn Fn(crate::tui::edits::Done),
) -> locallibrary::Result<AccountSignedIn> {
    let done = match start.keys.is_empty() {
        true => {
            open(&start.url, show);
            plugins.finish_account_sign_in(&start.id, BROWSER_WAIT, ctx)?
        }
        false => {
            let Some((keys, name)) = entered_keys(tx, start) else {
                plugins.cancel_sign_in(&start.id);
                return Err(locallibrary::Error::Cancelled);
            };
            plugins.finish_account_sign_in_with_keys(&start.id, &keys, name.as_deref())?
        }
    };
    super::restoring::after_sign_in(&done, show);
    Ok(done)
}

impl App {
    /// Sign in to an account of type `kind` through the account plugin `with` in the background:
    /// the browser opens on the service's sign-in page (the link is shown when it can't), or for
    /// a type signed in to with keys a form takes them, and once it comes back (or they're
    /// entered) the vault keeps the account. Esc stops waiting, or closes the form.
    pub(in crate::tui) fn account_sign_in(&mut self, kind: &'static str, with: &'static str) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let (vault_root, tx) = (self.vault_root.clone(), self.sender());
        self.task_showing("Signing in".into(), move |ctx, show| {
            let vault = Vault::open_or_init(&vault_root)?;
            let start = plugins.begin_account_sign_in(kind, with, None, None, &[], None, &vault)?;
            let said = format!("{} signed in", finish_sign_in(plugins, &start, &tx, ctx, show)?.account.name);
            Ok(Box::new(move |app: &mut App| app.toast(said, Level::Info)))
        });
    }

    /// As the player starts, a warning of each account the vault keeps that signs itself out
    /// within `WARN_DAYS` (read without the keychain), saying where to sign in again.
    pub(in crate::tui) fn warn_signing_out(&mut self) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let Ok(Some(vault)) = Vault::open_existing(&self.vault_root) else { return };
        let kept = plugins.kept_accounts(&vault).unwrap_or_default();
        let now = loclib_model::timestamp::now();
        let due = kept.iter().filter(|a| a.due_soon(now)).filter_map(|a| {
            Some(format!("the {} {} {}", title(plugins, a), a.name, crate::account_cmd::signing_out(a.signs_out?, now)))
        });
        let due: Vec<String> = due.collect();
        if !due.is_empty() {
            self.toast(format!("{}: sign in to it again from the palette (:)", due.join("; ")), Level::Info);
        }
    }

    /// Sign out of the account the palette marked `mark` in the background: it's forgotten here,
    /// and its service is told to forget its tokens too when it has a way to be. Every plugin's
    /// access to it is removed until signing in again restores it.
    pub(in crate::tui) fn account_sign_out(&mut self, marked: u64) {
        let Ok(plugins) = crate::plugins::host() else { return };
        let vault_root = self.vault_root.clone();
        self.task("Signing out".into(), move |_| {
            let vault = Vault::open_or_init(&vault_root)?;
            let kept = plugins.kept_accounts(&vault)?;
            let a = kept.iter().find(|a| mark(a) == marked);
            let a = a.ok_or_else(|| locallibrary::Error::NotFound("that account was signed out".into()))?;
            let out = plugins.sign_out_account(&a.plugin, &a.subject, &vault)?;
            let said = match out.revoked {
                true => format!("signed out of {}", a.name),
                false => format!("signed out of {} on this computer", a.name),
            };
            Ok(Box::new(move |app: &mut App| app.toast(said, Level::Info)))
        });
    }
}
