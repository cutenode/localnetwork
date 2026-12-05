//! `watch --install`: run `locallibrary watch --pull --sync-group` whenever you log in, as a
//! launchd agent on macOS or a systemd user service on Linux. The names match what docs/store.md
//! used to have people write by hand, so installing replaces one made that way.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, bail};

const LAUNCHD_LABEL: &str = "local.locallibrary.watch";
const SYSTEMD_UNIT: &str = "locallibrary-watch.service";

/// Where the agent's definition lives on this system, or `None` where installing isn't supported.
pub fn path() -> Option<PathBuf> {
    let home = std::env::home_dir()?;
    if cfg!(target_os = "macos") {
        return Some(home.join("Library/LaunchAgents").join(format!("{LAUNCHD_LABEL}.plist")));
    }
    if cfg!(target_os = "linux") {
        let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
        return Some(config.join("systemd/user").join(SYSTEMD_UNIT));
    }
    None
}

pub fn installed() -> bool {
    path().is_some_and(|p| p.exists())
}

/// Where `watch` logs to when run at log in, as something to tell people.
pub fn log_location() -> String {
    match log_file() {
        Some(f) => f.display().to_string(),
        None => format!("journalctl --user -u {SYSTEMD_UNIT}"),
    }
}

fn log_file() -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    std::env::home_dir().map(|h| h.join("Library/Logs/locallibrary-watch.log"))
}

/// Writes the agent running this executable with `args`, and starts it now (restarting one that
/// was running, so new arguments take effect). Where it was written.
pub fn install(args: &[String]) -> Result<PathBuf> {
    let Some(path) = path() else {
        bail!(
            "`watch --install` works on macOS and Linux; on Windows, make a Task Scheduler task that runs \
             `locallibrary watch --pull --sync-group` at log on"
        );
    };
    let definition = definition(&agent_program()?, args, log_file().as_deref());
    let dir = path.parent().expect("a file in a folder");
    fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    fs::write(&path, definition).with_context(|| format!("writing {}", path.display()))?;
    if cfg!(target_os = "macos") {
        let _ = launchctl(&["bootout", &launchd_target()]);
        launchctl(&["bootstrap", &format!("gui/{}", uid()), &path.display().to_string()])?;
    } else {
        systemctl(&["daemon-reload"])?;
        systemctl(&["enable", SYSTEMD_UNIT])?;
        systemctl(&["restart", SYSTEMD_UNIT])?;
    }
    Ok(path)
}

/// What an agent or a scheduled run starts, before its own arguments: [`program`] of this
/// executable, at a path an upgrade keeps ([`lasting`]), and on macOS the copy drive writes run
/// from (see `launchd`), made now, when it can be.
pub(crate) fn agent_program() -> Result<Vec<String>> {
    let exe = lasting(&std::env::current_exe().context("finding the locallibrary executable")?);
    #[cfg(target_os = "macos")]
    let copy = crate::launchd::clean_copy().ok();
    #[cfg(not(target_os = "macos"))]
    let copy: Option<PathBuf> = None;
    Ok(program(&exe, copy.as_deref()))
}

/// The command line starting `exe`, before its arguments. With `copy`, the copy drive writes run
/// from on macOS (so they leave no `._` files), a shell that first writes the copy again from
/// `exe` when it isn't `exe`'s bytes (after an upgrade, which replaces `exe` and leaves the copy
/// as it was) and then runs the copy, or `exe` when the copy couldn't be written.
pub(crate) fn program(exe: &Path, copy: Option<&Path>) -> Vec<String> {
    let exe = exe.display().to_string();
    let Some(copy) = copy else { return vec![exe] };
    // In a subshell, so the copy's umask isn't the run's.
    let script = format!(
        r#"/usr/bin/cmp -s "$1" "$2" || ({COPY_SCRIPT}); exe=$1 copy=$2; shift 2; /usr/bin/cmp -s "$exe" "$copy" && exec "$copy" "$@"; exec "$exe" "$@""#
    );
    ["/bin/sh", "-c", &script, "sh", &exe, &copy.display().to_string()].map(String::from).into()
}

/// How a launchd job writes the copy drive writes run from (see `launchd`), given the executable
/// (`$1`) and the copy's path (`$2`): `cat` writes the bytes alone, and as launchd started it, the
/// file carries no provenance (`cp` would copy the attribute). Each job writes a part of its own
/// and renames it into place, so two making the copy at once never share a file.
pub(crate) const COPY_SCRIPT: &str =
    r#"umask 077 && /bin/cat "$1" > "$2.$$.part" && /bin/chmod 700 "$2.$$.part" && /bin/mv -f "$2.$$.part" "$2""#;

/// Where `exe` stays after an upgrade: Homebrew installs each version in its own folder of its
/// Cellar (`PREFIX/Cellar/locallibrary/VERSION/bin/locallibrary`, which Linux names as this
/// executable) and removes it on the next `brew upgrade`, but keeps `PREFIX/opt/locallibrary`
/// pointing at the version installed. Any other path is kept as it is.
pub(crate) fn lasting(exe: &Path) -> PathBuf {
    let Some(cellar) = exe.ancestors().find(|a| a.file_name().is_some_and(|n| n == "Cellar")) else {
        return exe.to_path_buf();
    };
    let mut parts = exe.strip_prefix(cellar).expect("an ancestor").components();
    let (Some(formula), Some(_version)) = (parts.next(), parts.next()) else { return exe.to_path_buf() };
    let opt = cellar.with_file_name("opt").join(formula).join(parts.as_path());
    match opt.exists() {
        true => opt,
        false => exe.to_path_buf(),
    }
}

/// Stops the agent and removes it. Where it was, or `None` when none was installed.
pub fn uninstall() -> Result<Option<PathBuf>> {
    let Some(path) = path().filter(|p| p.exists()) else { return Ok(None) };
    if cfg!(target_os = "macos") {
        // Not loaded (stopped by hand, or never since a restart) is fine: it's removed either way.
        let _ = launchctl(&["bootout", &launchd_target()]);
    } else {
        systemctl(&["disable", "--now", SYSTEMD_UNIT])?;
    }
    fs::remove_file(&path).with_context(|| format!("removing {}", path.display()))?;
    if !cfg!(target_os = "macos") {
        systemctl(&["daemon-reload"])?;
    }
    Ok(Some(path))
}

fn launchd_target() -> String {
    format!("gui/{}/{LAUNCHD_LABEL}", uid())
}

#[cfg(unix)]
pub(crate) fn uid() -> u32 {
    // SAFETY: getuid has no preconditions and can't fail.
    unsafe { libc::getuid() }
}

#[cfg(not(unix))]
pub(crate) fn uid() -> u32 {
    unreachable!("launchd is macOS only")
}

fn launchctl(args: &[&str]) -> Result<()> {
    run("launchctl", args)
}

fn systemctl(args: &[&str]) -> Result<()> {
    run("systemctl", &[&["--user"], args].concat())
}

pub(crate) fn run(program: &str, args: &[&str]) -> Result<()> {
    let out = Command::new(program).args(args).output().with_context(|| format!("running {program}"))?;
    if !out.status.success() {
        bail!("`{program} {}` failed: {}", args.join(" "), String::from_utf8_lossy(&out.stderr).trim());
    }
    Ok(())
}

/// `s` as text in a plist.
pub(crate) fn xml(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// `s` as one argument of a systemd unit's command line, which expands % specifiers and $
/// variables even inside quotes.
pub(crate) fn systemd_quoted(s: &str) -> String {
    format!("\"{}\"", s.replace('\\', "\\\\").replace('"', "\\\"").replace('%', "%%").replace('$', "$$"))
}

/// The agent running `program` with `args`: launchd's logging to `log` (macOS names one), else
/// systemd's.
fn definition(program: &[String], args: &[String], log: Option<&Path>) -> String {
    match log {
        Some(log) => plist(program, args, log),
        None => unit(program, args),
    }
}

/// A launchd agent running `program` with `args` that runs at log in, is started again if it
/// stops, and logs to `log`.
fn plist(program: &[String], args: &[String], log: &Path) -> String {
    let arguments: String = program.iter().chain(args).map(|a| format!("    <string>{}</string>\n", xml(a))).collect();
    let log = xml(&log.display().to_string());
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
{arguments}  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#
    )
}

/// A systemd user service running `program` with `args` that starts with the user's session and
/// again if it fails.
fn unit(program: &[String], args: &[String]) -> String {
    let command: Vec<String> = program.iter().chain(args).map(|a| systemd_quoted(a)).collect();
    format!(
        "[Unit]\nDescription=Save rekordbox drives into the locallibrary store as they're plugged in\n\n\
         [Service]\nExecStart={}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n",
        command.join(" ")
    )
}

#[cfg(test)]
mod tests;
