//! `watch --install`: run `locallibrary watch --pull --sync-group` whenever you log in, as a
//! launchd agent on macOS or a systemd user service on Linux. Each vault has an agent of its own,
//! named by a short hash of its folder, so installing one never replaces another vault's. One
//! installed under the name every vault shared before is taken out when it watches the vault
//! being installed.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use anyhow::{Context, Result, bail};
use locallibrary::Vault;

use crate::scheduler::{self, Scheduler};

/// A login agent as the service manager knows it, and where its definition lives.
struct Agent {
    /// launchd's label, or systemd's unit.
    name: String,
    file: PathBuf,
}

impl Agent {
    /// The agent on `s` watching the vault at `root` (absolute), or with `None` the one name every
    /// vault shared before each had its own. `None` where installing isn't supported.
    fn of(s: &Scheduler, root: Option<&Path>) -> Option<Agent> {
        let id = root.map(vault_id);
        let (name, file) = match s.os {
            "macos" => {
                let name = format!("local.locallibrary.watch{}", id.map(|i| format!(".{i}")).unwrap_or_default());
                let file = s.home.join("Library/LaunchAgents").join(format!("{name}.plist"));
                (name, file)
            }
            "linux" => {
                let name = format!("locallibrary-watch{}.service", id.map(|i| format!("-{i}")).unwrap_or_default());
                (name.clone(), s.systemd.join(name))
            }
            _ => return None,
        };
        Some(Agent { name, file })
    }

    /// The agent installed under the name every vault shared, when it watches the vault at `root`.
    fn shared(s: &Scheduler, root: &Path) -> Option<Agent> {
        let agent = Agent::of(s, None)?;
        let text = fs::read_to_string(&agent.file).ok()?;
        watches(&text, root, s.os == "macos").then_some(agent)
    }

    /// The agents installed that watch the vault at `root`: its own, and the shared one.
    fn installed(s: &Scheduler, root: &Path) -> Vec<Agent> {
        let own = Agent::of(s, Some(root)).filter(|a| a.file.exists());
        own.into_iter().chain(Agent::shared(s, root)).collect()
    }

    /// Stops it and removes its definition.
    fn remove(&self, s: &Scheduler) -> Result<()> {
        let launchd = s.os == "macos";
        match launchd {
            // Not loaded (stopped by hand, or never since a restart) is fine: it's removed either way.
            true => {
                let _ = s.run("launchctl", &["bootout", &launchd_target(s, &self.name)]);
            }
            false => s.run("systemctl", &["--user", "disable", "--now", &self.name])?,
        }
        fs::remove_file(&self.file).with_context(|| format!("removing {}", self.file.display()))?;
        if !launchd {
            s.run("systemctl", &["--user", "daemon-reload"])?;
        }
        Ok(())
    }
}

/// A short name for the vault at `root` (absolute), so each vault's agent and schedules have
/// names of their own.
pub(crate) fn vault_id(root: &Path) -> String {
    blake3::hash(root.as_os_str().as_encoded_bytes()).to_hex()[..8].to_string()
}

/// The folder of the vault `vault` names (`None`: the default one), absolute, as agents are named
/// by it.
fn root(vault: &Option<PathBuf>) -> PathBuf {
    let root = vault.clone().unwrap_or_else(Vault::default_root);
    std::path::absolute(&root).unwrap_or(root)
}

/// Whether the definition `text` (launchd's, else systemd's), written by `watch --install`, watches
/// the vault at `root`: it names it after `--vault`, or names none and `root` is the default vault.
fn watches(text: &str, root: &Path, launchd: bool) -> bool {
    match text.contains(&written(&["--vault".into()], launchd)) {
        true => text.contains(&written(&["--vault".into(), root.display().to_string()], launchd)),
        false => root == self::root(&None),
    }
}

/// Whether installing is supported here: on macOS and Linux, with a home folder.
pub fn supported() -> bool {
    Scheduler::here().is_ok_and(|s| Agent::of(&s, None).is_some())
}

/// Whether an agent watching the vault `vault` names is installed.
pub fn installed(vault: &Option<PathBuf>) -> bool {
    Scheduler::here().is_ok_and(|s| !Agent::installed(&s, &root(vault)).is_empty())
}

/// Writes the agent running this executable with `args`, named by the vault they name, and starts
/// it now (restarting one that was running, so new arguments take effect). Where it was written,
/// and where it logs to, as something to tell people.
pub fn install(args: &[String]) -> Result<(PathBuf, String)> {
    scheduler::allowed()?;
    let vault = args.iter().position(|a| a == "--vault").and_then(|i| args.get(i + 1)).map(PathBuf::from);
    let (s, root) = (Scheduler::here()?, root(&vault));
    let Some(agent) = Agent::of(&s, Some(&root)) else {
        bail!(
            "`watch --install` works on macOS and Linux; on Windows, make a Task Scheduler task that runs \
             `locallibrary watch --pull --sync-group` at log on"
        );
    };
    if let Some(shared) = Agent::shared(&s, &root) {
        shared.remove(&s)?;
    }
    let launchd = s.os == "macos";
    let log = launchd.then(|| s.home.join(format!("Library/Logs/locallibrary-watch-{}.log", vault_id(&root))));
    let definition = definition(&agent.name, &s.program()?, args, log.as_deref());
    let dir = agent.file.parent().expect("a file in a folder");
    fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    fs::write(&agent.file, definition).with_context(|| format!("writing {}", agent.file.display()))?;
    let file = agent.file.display().to_string();
    if launchd {
        let _ = s.run("launchctl", &["bootout", &launchd_target(&s, &agent.name)]);
        s.run("launchctl", &["bootstrap", &format!("gui/{}", s.uid), &file])?;
    } else {
        s.run("systemctl", &["--user", "daemon-reload"])?;
        s.run("systemctl", &["--user", "enable", &agent.name])?;
        s.run("systemctl", &["--user", "restart", &agent.name])?;
    }
    let log = log.map_or_else(|| format!("journalctl --user -u {}", agent.name), |l| l.display().to_string());
    Ok((agent.file, log))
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

/// Stops the agents watching the vault `vault` names and removes them. Where its own was (else the
/// shared one), or `None` when none was installed.
pub fn uninstall(vault: &Option<PathBuf>) -> Result<Option<PathBuf>> {
    let (s, mut removed) = (Scheduler::here()?, None);
    for agent in Agent::installed(&s, &root(vault)) {
        agent.remove(&s)?;
        removed.get_or_insert(agent.file);
    }
    Ok(removed)
}

fn launchd_target(s: &Scheduler, label: &str) -> String {
    format!("gui/{}/{label}", s.uid)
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

/// `args` as an agent's definition has them: a `<string>` line each in launchd's, quoted words in
/// systemd's.
fn written(args: &[String], launchd: bool) -> String {
    match launchd {
        true => args.iter().map(|a| format!("    <string>{}</string>\n", xml(a))).collect(),
        false => args.iter().map(|a| systemd_quoted(a)).collect::<Vec<_>>().join(" "),
    }
}

/// The agent running `program` with `args`: launchd's, labelled `label` and logging to `log`
/// (macOS names one), else systemd's.
fn definition(label: &str, program: &[String], args: &[String], log: Option<&Path>) -> String {
    match log {
        Some(log) => plist(label, program, args, log),
        None => unit(program, args),
    }
}

/// A launchd agent labelled `label` running `program` with `args` that runs at log in, is started
/// again if it stops, and logs to `log`.
fn plist(label: &str, program: &[String], args: &[String], log: &Path) -> String {
    let arguments = written(&[program, args].concat(), true);
    let (label, log) = (xml(label), xml(&log.display().to_string()));
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>{label}</string>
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
    format!(
        "[Unit]\nDescription=Save rekordbox drives into the locallibrary vault as they're plugged in\n\n\
         [Service]\nExecStart={}\nRestart=on-failure\n\n[Install]\nWantedBy=default.target\n",
        written(&[program, args].concat(), false)
    )
}

#[cfg(test)]
mod tests;
