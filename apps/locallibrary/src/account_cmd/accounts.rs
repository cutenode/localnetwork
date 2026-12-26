//! `account TYPE sign-in` and `account TYPE:NAME status|sign-out|restore`: the accounts the vault
//! keeps besides the DJ account, signed in to through account plugins in the browser or with keys
//! (their tokens and keys never shown), and listed with the plugins that have access to them.
//! Signing out removes that access, and signing in again restores it (see [`super::restoring`]).

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::{Args, ValueEnum};
use indexmap::IndexMap;
use locallibrary::local_time;
use locallibrary::plugin::{
    Access, Account, AccountId, AccountSignIn, AccountSignedIn, Accounts, EnteredKeys, Plugins, Restoring,
};
use locallibrary::progress::Ctx;
use loclib_plugin::AccountType;

use crate::browser::{BrowserArgs, round_trip};
use crate::jobs_cmd::usage;
use crate::output::{Output, dim, heading, ok, plural, read_entry, warn};
use crate::plugins;

#[derive(Clone, Copy, PartialEq, Eq, ValueEnum)]
pub(super) enum Action {
    /// Show it
    Status,
    /// Sign in to an account of the type in the browser, or with its keys read from stdin
    /// (TYPE:NAME: again, as that account)
    SignIn,
    /// Sign out: its tokens are removed from this computer, the service is told when it can be,
    /// and every plugin's access to it is removed until it's restored
    SignOut,
    /// Give plugins back the access they had to it before it was signed out
    Restore,
}

#[derive(Args)]
pub(super) struct SignInArgs {
    /// With sign-in: the account plugin to sign in through [default: the only one providing the
    /// type]
    #[arg(long, value_name = "PLUGIN")]
    with: Option<String>,
    /// With sign-in: give this plugin access to it (its default for the type when it has none)
    #[arg(long = "for", value_name = "PLUGIN")]
    for_plugin: Option<String>,
    /// With sign-in: a scope of the type's to ask for besides (repeatable; `plugin info` lists
    /// them)
    #[arg(long = "scope", value_name = "SCOPE")]
    scopes: Vec<String>,
    /// With sign-in: give plugins back the access they had to it before it was signed out,
    /// without asking
    #[arg(long, conflicts_with = "reset")]
    restore: bool,
    /// With sign-in: forget the access plugins had to it before it was signed out, without
    /// asking
    #[arg(long)]
    reset: bool,
    #[command(flatten)]
    browser: BrowserArgs,
}

pub(super) fn run(
    target: &str,
    action: Action,
    args: SignInArgs,
    vault_path: &Option<PathBuf>,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<ExitCode> {
    let plugins = plugins::host()?;
    let (kind, named) = match target.split_once(':') {
        Some((kind, named)) => (kind, Some(named)),
        None => (target, None),
    };
    let signing_in = args.with.is_some() || args.for_plugin.is_some() || !args.scopes.is_empty();
    if action != Action::SignIn && (signing_in || args.restore || args.reset) {
        return Err(usage("--with, --for, --scope, --restore and --reset go with sign-in"));
    }
    if action == Action::SignIn {
        let vault = crate::open_vault(vault_path)?;
        // Signed in again as an account kept, or one signed out that plugins had access to.
        let known = plugins.accounts_and_accesses(&vault)?.accounts;
        let again = named.map(|named| find(&known, kind, named)).transpose()?;
        let with = match (args.with, again) {
            (Some(with), _) => with,
            (None, Some(a)) => a.plugin.clone(),
            (None, None) => plugins.provider(kind, None)?,
        };
        let subject = again.map(|a| a.subject.as_str());
        let restoring = match (args.restore, args.reset) {
            (true, _) => Some(Restoring::Restore),
            (_, true) => Some(Restoring::Reset),
            _ => None,
        };
        let for_plugin = args.for_plugin.as_deref();
        let start = plugins.begin_account_sign_in(kind, &with, for_plugin, subject, &args.scopes, restoring, &vault)?;
        let done = finish_sign_in(plugins, &start, args.browser, out, ctx)?;
        let code = out.done(&done, |d| signed_in(plugins, d, for_plugin));
        super::restoring::after_sign_in(plugins, &done, &vault, out)?;
        return Ok(code);
    }
    let named =
        named.ok_or_else(|| usage(format!("name an account: {kind}:NAME (`locallibrary account` lists them)")))?;
    let vault = crate::diff_cmd::existing_vault(vault_path)?;
    let all = vault.as_ref().map(|s| plugins.accounts_and_accesses(s)).transpose()?.unwrap_or_default();
    let a = find(&all.accounts, kind, named)?.clone();
    if action == Action::Status {
        let is_it = |x: &AccountId| x.plugin == a.plugin && x.subject == a.subject;
        let to_it = |of: Vec<Access>| of.into_iter().filter(|x| is_it(&x.account)).collect();
        let (accesses, remembered) = (to_it(all.accesses), to_it(all.remembered));
        let restore_automatically =
            all.restore_automatically.into_iter().filter(|s| s.account.as_ref().is_none_or(is_it)).collect();
        let one = Accounts { accounts: vec![a], accesses, remembered, restore_automatically };
        out.emit(&one, |one| list(plugins, one));
        return Ok(ExitCode::SUCCESS);
    }
    let vault = vault.ok_or_else(|| usage(format!("{} isn't signed in", a.name)))?;
    if action == Action::Restore {
        let account = AccountId { plugin: a.plugin.clone(), subject: a.subject.clone() };
        let back = plugins.restore_access(&account, None, &vault)?;
        return Ok(out.done(&back, |back| match back.is_empty() {
            true => say!("{}", dim("No plugin had access to it to give back.")),
            false => super::restoring::restored(plugins, back),
        }));
    }
    let r = plugins.sign_out_account(&a.plugin, &a.subject, &vault)?;
    Ok(out.done(&r, |r| match r.revoked || !r.account.signed_in {
        true => ok(format!("Signed out of {}", r.account.name)),
        false => ok(format!("Signed out of {} on this computer", r.account.name)),
    }))
}

/// `account [TYPE:NAME] --restore-automatically on|off`: Automatically Restore Access for the
/// account `target` names, or for every account without a setting of its own.
pub(super) fn restore_automatically(
    target: Option<&str>,
    on: bool,
    vault_path: &Option<PathBuf>,
    out: Output,
) -> Result<ExitCode> {
    let plugins = plugins::host()?;
    let vault = crate::open_vault(vault_path)?;
    let named = target.map(|target| {
        let (kind, named) = target
            .split_once(':')
            .ok_or_else(|| usage(format!("name an account: {target}:NAME (`locallibrary account` lists them)")))?;
        let known = plugins.accounts_and_accesses(&vault)?.accounts;
        let a = find(&known, kind, named)?;
        Ok::<_, anyhow::Error>((AccountId { plugin: a.plugin.clone(), subject: a.subject.clone() }, called(plugins, a)))
    });
    let named = named.transpose()?;
    let setting = plugins.restore_automatically(named.as_ref().map(|(id, _)| id), on, &vault)?;
    let which = named.map_or("every account".to_string(), |(_, called)| format!("the {called}"));
    let state = if on { "on" } else { "off" };
    Ok(out.done(&setting, |_| ok(format!("Automatically Restore Access is {state} for {which}"))))
}

/// Finishes the sign-in `start` began: with the keys the user enters when it asks for keys (see
/// [`with_keys`]), else with the browser round trip.
pub(super) fn finish_sign_in(
    plugins: &Plugins,
    start: &AccountSignIn,
    browser: BrowserArgs,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<AccountSignedIn> {
    if !start.keys.is_empty() {
        return with_keys(plugins, start);
    }
    let finish = |wait| plugins.finish_account_sign_in(&start.id, wait, ctx);
    let paste = |url: &str| plugins.finish_account_sign_in_with_url(&start.id, url);
    round_trip(&start.url, browser, out, finish, paste, || plugins.cancel_sign_in(&start.id))
}

/// Finishes the sign-in `start` began with the keys it asks for (see [`read_keys`]). What
/// finishing says goes as it is, never holding a key.
fn with_keys(plugins: &Plugins, start: &AccountSignIn) -> Result<AccountSignedIn> {
    let (entered, name) = read_keys(start)?;
    Ok(plugins.finish_account_sign_in_with_keys(&start.id, &entered, name.as_deref())?)
}

/// The keys the sign-in `start` asks for, by name, read after saying where to get them (never
/// opening the browser): each typed without being shown in a terminal, else a line each in the
/// order it lists them; then, when the user names the account, its name, typed or the next line.
pub(super) fn read_keys(start: &AccountSignIn) -> std::io::Result<EnteredKeys> {
    eprintln!("{}\n  {}", getting_keys(start), start.url);
    let mut entered = IndexMap::new();
    for (name, title) in &start.keys {
        entered.insert(name.clone(), read_entry(title, true)?);
    }
    let name = start.named.then(|| read_entry("Account name", false)).transpose()?;
    Ok((entered, name))
}

/// Where the keys the sign-in `start` asks for are got, its `url` to follow: "Get the Mock
/// account's Access key and Secret key at".
pub fn getting_keys(start: &AccountSignIn) -> String {
    let title = &start.title;
    let titles: Vec<&str> = start.keys.values().map(String::as_str).collect();
    let (last, rest) = titles.split_last().unwrap_or((&"", &[]));
    let which = if rest.is_empty() { last.to_string() } else { format!("{} and {last}", rest.join(", ")) };
    format!("Get the {title} account's {which} at")
}

/// The account of type `kind` named `named` (its subject, or what it's shown as) among `all`.
pub(super) fn find<'a>(all: &'a [Account], kind: &str, named: &str) -> Result<&'a Account> {
    let of_kind = || all.iter().filter(|a| a.kind == kind);
    if let Some(a) = of_kind().find(|a| a.subject == named) {
        return Ok(a);
    }
    let by_name: Vec<&Account> = of_kind().filter(|a| a.name == named).collect();
    match by_name.as_slice() {
        [one] => Ok(one),
        [] => Err(locallibrary::Error::NotFound(format!(
            "the {kind} account {named:?} (`locallibrary account` lists them)"
        ))
        .into()),
        several => {
            let subjects: Vec<&str> = several.iter().map(|a| a.subject.as_str()).collect();
            Err(usage(format!(
                "several {kind} accounts are {named}: name one as {kind}:SUBJECT ({})",
                subjects.join(", ")
            )))
        }
    }
}

/// The account type `kind` as the account plugin `with` provides it, if it's installed.
pub(super) fn account_type<'a>(plugins: &'a Plugins, with: &str, kind: &str) -> Option<&'a AccountType> {
    plugins.manifest(with).ok()?.contributes.account_types.iter().find(|t| t.name == kind)
}

/// What `a` is called: see [`named`].
pub(super) fn called(plugins: &Plugins, a: &Account) -> String {
    named(plugins, &a.kind, &a.plugin, &a.name)
}

/// What the account of type `kind` shown as `name` that `with` signed in is called: its type's
/// title, `account` and its name, then the account plugin when several provide the type.
pub(super) fn named(plugins: &Plugins, kind: &str, with: &str, name: &str) -> String {
    let title = account_type(plugins, with, kind).map_or(kind, |t| &t.title);
    match plugins.providing(kind).len() > 1 {
        true => format!("{title} account {name} (through {with})"),
        false => format!("{title} account {name}"),
    }
}

/// The titles of `scopes` (by name) as `t` has them, their names where it doesn't.
pub(super) fn titles<'a>(t: Option<&'a AccountType>, scopes: &'a [String]) -> Vec<&'a str> {
    scopes.iter().map(|s| t.and_then(|t| t.scopes.get(s)).map_or(s.as_str(), |s| &s.title)).collect()
}

/// What signing in did, for `for_plugin` when it was for one.
fn signed_in(plugins: &Plugins, d: &AccountSignedIn, for_plugin: Option<&str>) {
    ok(format!("Signed in to the {}", called(plugins, &d.account)));
    if let Some(other) = &d.instead_of {
        let unused = for_plugin.map(|p| format!(", so {p} wasn't given access")).unwrap_or_default();
        warn(format!("the browser signed in to another account than {other}, which is still kept{unused}"));
    }
    if let Some(access) = &d.access {
        let default = if access.default { ", its default" } else { "" };
        say!("  {}", dim(format!("{} has access to it{default}", access.plugin)));
    }
    declined(plugins, d);
}

/// What the service declined of what signing in `d` was to give a plugin, if it declined any.
pub(super) fn declined(plugins: &Plugins, d: &AccountSignedIn) {
    let Some(access) = d.access.as_ref().filter(|_| !d.declined.is_empty()) else { return };
    let t = account_type(plugins, &d.account.plugin, &d.account.kind);
    warn(format!("the service didn't allow {} to {}", access.plugin, titles(t, &d.declined).join(", ")));
}

/// When, as of `now`, an account that signs itself out at `at` does: on its day and in how many
/// days, at its time when that's today, or that it has.
pub fn signing_out(at: chrono::DateTime<chrono::Utc>, now: chrono::DateTime<chrono::Utc>) -> String {
    let left = at - now;
    match left.num_days() {
        _ if left <= chrono::Duration::zero() => format!("signed itself out at {}", local_time(at, "%Y-%m-%d %H:%M")),
        0 => format!("signs itself out at {} (today)", local_time(at, "%Y-%m-%d %H:%M")),
        days => format!("signs itself out on {} ({})", local_time(at, "%Y-%m-%d"), plural(days as usize, "day")),
    }
}

/// Each of `all`'s accounts: its type, name and account plugin, whether it's signed in and when
/// it signs itself out (warning in its last days), what the service gave it, which plugins have access
/// to it, and which had before it was signed out.
pub(super) fn list(plugins: &Plugins, all: &Accounts) {
    let to = |a: &Account, of: &[Access]| -> Vec<Access> {
        of.iter().filter(|x| x.account.plugin == a.plugin && x.account.subject == a.subject).cloned().collect()
    };
    for a in &all.accounts {
        show(plugins, a, &to(a, &all.accesses), &to(a, &all.remembered));
    }
}

fn show(plugins: &Plugins, a: &Account, accesses: &[Access], remembered: &[Access]) {
    heading(&called(plugins, a));
    let again = format!("`locallibrary account {}:{} sign-in` signs in again", a.kind, a.subject);
    let mut state = match (a.signed_in, a.refreshes) {
        (false, _) => format!("signed out: {again}"),
        (true, true) => "signed in, refreshed on its own".into(),
        (true, false) => "signed in".into(),
    };
    let now = loclib_model::timestamp::now();
    if let Some(at) = a.signs_out.filter(|_| a.signed_in) {
        state = format!("{state} · {}", signing_out(at, now));
    }
    match a.scopes.is_empty() {
        true => say!("  {}", dim(state)),
        false => say!("  {}", dim(format!("{state} · allowed: {}", a.scopes.join(" ")))),
    }
    if let Some(at) = a.signs_out.filter(|_| a.due_soon(now)) {
        warn(format!("it {}: {again}", signing_out(at, now)));
    }
    let who = |of: &[Access]| -> String {
        let each = of.iter().map(|x| if x.default { format!("{} (default)", x.plugin) } else { x.plugin.clone() });
        each.collect::<Vec<_>>().join(", ")
    };
    if !accesses.is_empty() {
        say!("  {}", dim(format!("access: {}", who(accesses))));
    }
    if !remembered.is_empty() {
        say!("  {}", dim(format!("access to restore: {}", who(remembered))));
    }
}
