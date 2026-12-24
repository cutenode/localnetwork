//! `locallibrary account`'s subcommands: sign in with an Atmosphere account (the account people
//! use for Bluesky and other AT Protocol apps) as the DJ account, see who's signed in, and sign
//! out.

use std::io::{BufRead, IsTerminal, Write};
use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::{Result, bail};
use chrono::{DateTime, Utc};
use clap::{Args, Subcommand};
use console::style;
use locallibrary::Vault;
use locallibrary::api::{self, AccountInfo, AccountStatus, Client, Storage};
use locallibrary::atmosphere;
use locallibrary::local_time;
use locallibrary::progress::Ctx;

use crate::browser::BrowserArgs;
use crate::output::{Output, dim, heading, ok, warn};

json_output! {
    "account status" => AccountStatus | AccountInfo,
    "account login" => crate::output::Envelope<(), AccountInfo>,
    "account logout" => crate::output::Envelope<(), api::LogoutReport>,
    "account flags" => api::FlagReport,
    "account client-metadata" => ClientMetadataWritten,
}

#[derive(Subcommand)]
pub(super) enum AccountCommand {
    /// Who's signed in as the DJ account
    Status {
        /// Also ask the account's server, refreshing the session if needed
        #[arg(long)]
        check: bool,
    },
    /// Sign in with your Atmosphere account in the browser
    Login(LoginArgs),
    /// Sign out: revoke the session and remove it from this computer
    Logout,
    /// Which feature flags are on for you
    Flags {
        /// Ask the website now, however recent its last answer
        #[arg(long)]
        refresh: bool,
    },
    /// Write the client metadata document servers fetch to learn who's signing in (Local
    /// Network's web app serves locallibrary's, from apps/web/src/lib/tools/locallibrary/). For
    /// locallibrary's developers: not in `--help`.
    #[command(hide = true)]
    ClientMetadata {
        /// Where it will be hosted
        #[arg(long, value_name = "URL", default_value = atmosphere::CLIENT_ID)]
        client_id: String,
        /// Scopes to allow besides atproto and publishing, which it always allows (repeatable)
        #[arg(long = "scope", value_name = "SCOPE")]
        scopes: Vec<String>,
        /// Write it to a file
        #[arg(long, short, value_name = "FILE")]
        output: Option<PathBuf>,
        /// With -o: replace the file if it's there already
        #[arg(long, requires = "output")]
        replace: bool,
    },
}

#[derive(Args)]
pub(super) struct LoginArgs {
    /// Your handle (alice.bsky.social), DID, or your account's server (https://bsky.social)
    /// [default: the handle you last signed in with]
    handle: Option<String>,
    /// Another client metadata document [default: $LOCALLIBRARY_OAUTH_CLIENT_ID, else
    /// locallibrary's own, or the development client while that isn't online]
    #[arg(long, value_name = "URL", conflicts_with = "dev_client")]
    client_id: Option<String>,
    /// Sign in as the http://localhost development client (servers ask about it every time)
    #[arg(long)]
    dev_client: bool,
    /// Keep the session in a file only you can read, not the system keychain (for computers
    /// without one)
    #[arg(long)]
    session_file: bool,
    /// Also allow publishing and taking down your My Settings, profile, sets, recordings, Picks, shared
    /// playlists and locks, keeping your personal space and sharing sets with
    /// your managers, and nothing else; publishing asks for this when it's needed
    #[arg(long)]
    publish: bool,
    /// Also allow this scope (repeatable), as AT Protocol permissions write one: repo:NSID lets a
    /// plugin write that record type
    #[arg(long = "scope", value_name = "SCOPE")]
    scopes: Vec<String>,
    #[command(flatten)]
    browser: BrowserArgs,
}

fn root(vault: &Option<PathBuf>) -> PathBuf {
    vault.clone().unwrap_or_else(Vault::default_root)
}

pub(super) fn run(command: AccountCommand, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let root = root(vault);
    match command {
        AccountCommand::Status { check: false } => {
            let s = api::account_status(&root)?;
            out.emit(&s, render_status);
        }
        AccountCommand::Status { check: true } => {
            let info = api::account_check(&root, ctx)?;
            out.emit(&info, |i| {
                render_account(i);
                ok(format!("{} answered for this session", i.auth_server));
            });
        }
        AccountCommand::Login(args) => return login(args, &root, out, ctx),
        AccountCommand::Logout => {
            let r = api::account_logout(&root)?;
            return Ok(out.done(&r, |r| {
                match &r.account {
                    None => say!("{}", dim("Not signed in to an Atmosphere account.")),
                    Some(a) if r.revoked => ok(format!("Signed out of {}", a.name())),
                    Some(a) => {
                        ok(format!("Signed out of {} on this computer", a.name()));
                        warn("the server couldn't be told; the session ends on its own within two weeks");
                    }
                }
                if let Some(why) = &r.left_behind {
                    warn(format!(
                        "its secrets are still on this computer ({why}); `locallibrary account logout` tries again"
                    ));
                }
            }));
        }
        AccountCommand::Flags { refresh } => {
            out.emit(&api::account_flags(&root, &api::AccountFlagsRequest { refresh }), render_flags);
        }
        AccountCommand::ClientMetadata { client_id, scopes, output, replace } => {
            let doc =
                api::account_client_metadata(&api::ClientMetadataRequest { client_id: client_id.clone(), scopes })?;
            let text = format!("{}\n", serde_json::to_string_pretty(&doc)?);
            match output {
                Some(path) => {
                    locallibrary::fsutil::write_output(&path, text.as_bytes(), replace)?;
                    out.emit(&ClientMetadataWritten { output: path, metadata: doc }, |w| {
                        ok(format!("wrote {}", w.output.display()));
                        let how = if client_id == atmosphere::CLIENT_ID {
                            format!("Host it at {client_id}; sign-in uses it once it's online")
                        } else {
                            format!("Host it at {client_id}, then sign in with --client-id {client_id}")
                        };
                        say!("  {}", dim(how));
                    });
                }
                None => print!("{text}"),
            }
        }
    }
    Ok(ExitCode::SUCCESS)
}

/// What `account client-metadata -o FILE` prints: where it wrote the document, and the document.
#[derive(serde::Serialize, schemars::JsonSchema)]
struct ClientMetadataWritten {
    output: PathBuf,
    /// The client metadata document, as servers fetch it.
    metadata: serde_json::Value,
}

fn login(args: LoginArgs, root: &std::path::Path, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    let interactive = !out.json && std::io::stdin().is_terminal();
    let mut handle = args.handle.clone();
    if handle.is_none() && interactive {
        let last = atmosphere::last_handle(root);
        eprint!(
            "Your Atmosphere handle, or your account's server{}: ",
            last.as_ref().map(|h| format!(" [{h}]")).unwrap_or_default()
        );
        std::io::stderr().flush().ok();
        let mut line = String::new();
        std::io::stdin().lock().read_line(&mut line)?;
        handle = Some(line.trim().to_string()).filter(|s| !s.is_empty()).or(last);
    }
    let req = api::AccountLoginRequest {
        handle,
        client_id: args.client_id.clone(),
        dev_client: args.dev_client,
        session_file: args.session_file.then_some(true),
        // What signing in asks for at the least, when it's asked for more.
        scopes: match args.scopes.is_empty() || args.publish {
            true => args.scopes,
            false => atmosphere::DEFAULT_SCOPES.iter().map(|s| s.to_string()).chain(args.scopes).collect(),
        },
        publish: args.publish,
    };
    let info = sign_in(root, &req, args.browser, out, ctx)?;
    Ok(out.done(&info, |i| {
        ok(format!("Signed in with your Atmosphere account as {}", style(i.name()).bold()));
        render_details(i);
    }))
}

/// The browser round trip: open the sign-in page, then wait for it to come back (or for the
/// address it ended up on to be pasted).
pub fn sign_in(
    root: &std::path::Path,
    req: &api::AccountLoginRequest,
    browser: BrowserArgs,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<AccountInfo> {
    #[cfg(debug_assertions)]
    if let Some(from) = std::env::var_os(TEST_SIGN_IN) {
        return test_sign_in(root, std::path::Path::new(&from));
    }
    let interactive = !out.json && std::io::stdin().is_terminal();
    let start = api::account_login_begin(root, req)?;
    if let Some(note) = &start.note {
        warn(note);
    }

    // The link goes to stderr so stdout stays the result (JSON with --json).
    let opened = browser.opens() && locallibrary::opener::open_url(&start.url).is_ok();
    if opened {
        eprintln!("Opening your browser to sign in with your Atmosphere account at {}…", style(&start.server).bold());
        eprintln!("{}", dim(format!("If it didn't open: {}", start.url)));
    } else {
        eprintln!("Sign in with your Atmosphere account at {}: open this link", style(&start.server).bold());
        eprintln!("  {}", start.url);
    }

    if browser.paste {
        if !interactive {
            api::account_login_cancel(&api::AccountLoginCancel { id: start.id.clone() });
            bail!("--paste needs a terminal to paste into");
        }
        eprint!("After approving, paste the address your browser ended up on: ");
        std::io::stderr().flush().ok();
        let mut line = String::new();
        std::io::stdin().lock().read_line(&mut line)?;
        Ok(api::account_login_paste(&api::AccountLoginPaste { id: start.id, url: line.trim().to_string() })?)
    } else {
        eprintln!(
            "{}",
            dim(format!("Waiting for you to approve (up to {}; Ctrl-C stops)…", atmosphere::span(browser.wait())))
        );
        let finish = api::AccountLoginFinish { id: start.id, timeout_secs: Some(browser.wait().as_secs()) };
        Ok(api::account_login_finish(&finish, ctx)?)
    }
}

/// Set by the CLI's tests: signing in takes the account signed in to the vault this names, as if
/// the browser had approved it, since a real sign-in needs a public authorization server. Only in
/// builds with debug assertions.
#[cfg(debug_assertions)]
const TEST_SIGN_IN: &str = "LOCALLIBRARY_TEST_SIGN_IN";

/// [`TEST_SIGN_IN`]'s sign-in: the account files of the vault at `from`, copied into `root`.
#[cfg(debug_assertions)]
fn test_sign_in(root: &std::path::Path, from: &std::path::Path) -> Result<AccountInfo> {
    for file in [atmosphere::session_store::ACCOUNT_FILE, atmosphere::session_store::SECRETS_FILE] {
        std::fs::copy(from.join(file), root.join(file))?;
    }
    Ok(atmosphere::status(root)?.expect("the vault named has an account signed in"))
}

/// Signing `account` in again, asking for the scopes `more` too and keeping what its session may
/// do now, with the same storage and (when it isn't locallibrary's own) the same client document.
/// It names the account by its DID, never its handle: a handle can move to another account, whose
/// server would then be asked for this session's scopes. The player signs in again with it too.
pub fn again_request(account: &AccountInfo, more: &[String]) -> api::AccountLoginRequest {
    let mut scopes = atmosphere::kept_scopes(account);
    for s in more {
        if !scopes.contains(s) {
            scopes.push(s.clone());
        }
    }
    api::AccountLoginRequest {
        handle: Some(account.did.clone()),
        client_id: match &account.client {
            Client::Hosted { client_id } if client_id != atmosphere::CLIENT_ID => Some(client_id.clone()),
            _ => None,
        },
        session_file: Some(account.storage == Storage::File),
        scopes,
        ..Default::default()
    }
}

/// Sign the signed-in account in again, asking for the scopes `more` too and keeping what its
/// session may do now (with the same storage and, when it isn't locallibrary's own, the same
/// client document): `allowing` says what for. The browser may approve another account: the
/// result says which.
pub fn sign_in_again(
    root: &std::path::Path,
    account: &AccountInfo,
    more: &[String],
    allowing: &str,
    browser: BrowserArgs,
    out: Output,
    ctx: &Ctx<'_>,
) -> Result<AccountInfo> {
    let info = sign_in(root, &again_request(account, more), browser, out, ctx)?;
    if !out.json {
        ok(format!("Signed in again as {}, allowing {allowing}", style(info.name()).bold()));
    }
    Ok(info)
}

fn storage_name(s: Storage) -> &'static str {
    match s {
        Storage::Keychain if cfg!(target_os = "macos") => "in the macOS Keychain",
        Storage::Keychain if cfg!(windows) => "in Windows Credential Manager",
        Storage::Keychain => "in the Secret Service keyring",
        Storage::File => "in atmosphere-session.json, readable only by you",
    }
}

pub(super) fn render_status(s: &AccountStatus) {
    match &s.account {
        Some(a) => render_account(a),
        None => {
            say!("{}", dim("Not signed in to an Atmosphere account."));
            let hint = s.last_handle.as_ref().map_or_else(
                || "locallibrary account login <handle>".to_string(),
                |h| format!("locallibrary account login {h}"),
            );
            say!(
                "{}",
                dim(format!("`{hint}` signs in with the account you use for Bluesky and other AT Protocol apps."))
            );
        }
    }
}

fn render_flags(r: &api::FlagReport) {
    heading("Feature flags");
    let width = r.flags.iter().map(|f| f.key.len()).max().unwrap_or(0);
    for f in &r.flags {
        say!("  {:width$}  {}", f.key, if f.on { "on" } else { "off" });
    }
    let fetched = r.fetched_at.map(|at| local_time(at, "%Y-%m-%d %H:%M").to_string());
    say!(
        "  {}",
        dim(match (r.freshness, fetched) {
            (api::Freshness::Fresh, Some(at)) => format!("fetched {at}"),
            (api::Freshness::Stale, Some(at)) => format!("fetched {at}; the website hasn't answered since"),
            _ => "no recent answer from the website, so every flag is off".to_string(),
        })
    );
    if r.needs_sign_in {
        say!("  {}", dim("flags for your account need a new sign-in: `locallibrary account login`"));
    }
}

fn render_account(a: &AccountInfo) {
    heading(&format!("Atmosphere account {}", a.name()));
    render_details(a);
}

/// When `a` is to sign in again, as of `now`: by its day and in how many days, by its time when
/// that's today, or that its session has likely ended.
pub fn again(a: &AccountInfo, now: DateTime<Utc>) -> String {
    let left = a.days_left(now);
    if left >= 1 {
        let days = crate::output::plural(left as usize, "day");
        format!("sign in again by {} ({days})", local_time(a.sign_in_again_by, "%Y-%m-%d"))
    } else if !a.expired(now) {
        format!("sign in again by {} (today)", local_time(a.sign_in_again_by, "%Y-%m-%d %H:%M"))
    } else {
        "the session has likely ended; sign in again".to_string()
    }
}

/// `https://bsky.social/` as `bsky.social`.
pub fn host(url: &str) -> &str {
    url.split("://").nth(1).unwrap_or(url).trim_end_matches('/')
}

fn render_details(a: &AccountInfo) {
    say!("  {}", dim(format!("{} · data on {} · signed in at {}", a.did, host(&a.pds), host(&a.auth_server))));
    let now = loclib_model::timestamp::now();
    let line = format!("signed in {} · {}", local_time(a.signed_in_at, "%Y-%m-%d"), again(a, now));
    match a.due_soon(now) {
        true => warn(line),
        false => say!("  {line}"),
    }
    // The player's sign-in may publish its keys and nothing else.
    let keys = |s: &String| s == atmosphere::KEYBINDS_SCOPE;
    let publishes = a.scopes.iter().any(|s| !keys(s) && atmosphere::PUBLISH_SCOPES.contains(&s.as_str()));
    let publishes_keys = a.scopes.iter().any(keys);
    let reports = a.scopes.iter().any(|s| s == atmosphere::REPORT_SCOPE);
    let known = |s: &String| {
        [
            &atmosphere::DEFAULT_SCOPES[..],
            &[atmosphere::REPORT_SCOPE, atmosphere::UPLOAD_SCOPE, atmosphere::KEYBINDS_SCOPE],
            &atmosphere::PUBLISH_SCOPES,
        ]
        .concat()
        .contains(&s.as_str())
    };
    let publishing = match (publishes, publishes_keys) {
        (true, _) => Some("publish your My Settings, profile, sets and their recordings"),
        (false, true) => Some("publish the player's keys"),
        (false, false) => None,
    };
    let may: Vec<&str> = publishing.into_iter().chain(reports.then_some("post bug reports")).collect();
    let can = match (a.scopes.iter().all(known), may.is_empty()) {
        (false, _) => format!("allowed: {}", a.scopes.join(" ")),
        (true, true) => "knows who you are; can't post or change anything".to_string(),
        (true, false) => format!("can {}; can't post or change anything else", may.join(" and ")),
    };
    say!("  {}", dim(format!("{can} · session kept {}", storage_name(a.storage))));
    match &a.client {
        Client::Hosted { client_id } => say!("  {}", dim(format!("client {client_id}"))),
        Client::Loopback => {
            say!("  {}", dim("signed in as the development client, which servers show as a local app"))
        }
    }
}

#[cfg(test)]
mod tests;
