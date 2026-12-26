//! Plugins' schedules on this computer's own scheduler, so they run with nothing open: turning one
//! on (its plugin's setting `schedules.<name>`) registers a launchd agent on macOS, a systemd user
//! timer on Linux or a Task Scheduler task on Windows, each running the schedule's command once,
//! `locallibrary --vault VAULT PLUGIN COMMAND`, every so many hours; turning it off takes it off
//! again. What's registered is this computer's alone, wherever the setting is kept, and the
//! vault's own: two vaults each turning one on register two.

use std::path::{Path, PathBuf};

use anyhow::Context as _;
use indexmap::IndexMap;
use locallibrary::plugin::{Plugins, SCHEDULES};
use locallibrary::{Error, Result, Vault};
use loclib_plugin::Schedule;
use serde_json::Value;

use crate::autostart;
use crate::scheduler::Scheduler;

/// Sets one of a plugin's settings, as [`Plugins::set_setting`] does. A schedule's switch also
/// registers the schedule with this computer's scheduler, or takes it off, and is put back as it
/// was when that fails, so the setting never says a schedule runs when it doesn't. Only a plugin
/// locallibrary ships has its schedule turned on, as a scheduled run has only those, and only
/// while its flags let it run.
pub fn set_setting(
    plugins: &Plugins,
    plugin: &str,
    vault: &Vault,
    key: &str,
    value: Option<Value>,
) -> Result<IndexMap<String, Value>> {
    let Some(name) = key.strip_prefix(SCHEDULES) else { return plugins.set_setting(plugin, vault, key, value) };
    let turning_on = value == Some(Value::Bool(true));
    if turning_on && !crate::plugins::ships(plugin) {
        return Err(Error::Invalid(format!(
            "the {plugin} plugin's schedules can't be turned on: a scheduled run has only the plugins locallibrary \
             ships"
        )));
    }
    if turning_on {
        plugins.held_back(plugin, vault)?;
        crate::scheduler::allowed().map_err(|e| Error::Invalid(format!("{e:#}")))?;
    }
    // Absolute, as a scheduled run starts in the scheduler's folder, not this one, and turning it off
    // from another folder names the same job.
    let root = std::path::absolute(vault.root()).map_err(|source| Error::Io { path: vault.root().into(), source })?;
    let before = plugins.settings(plugin, Some(vault))?.get(key).cloned();
    let settings = plugins.set_setting(plugin, vault, key, value)?;
    let manifest = plugins.manifest(plugin)?;
    let schedule = manifest.contributes.schedules.iter().find(|s| s.name == name);
    let schedule = schedule.ok_or_else(|| Error::NotFound(format!("the {plugin} plugin's schedule {name:?}")))?;
    let on = settings.get(key) == Some(&Value::Bool(true));
    let job = Job::new(plugin, schedule, &root);
    let done = Scheduler::here().and_then(|s| match on {
        true => job.register(&s),
        false => job.unregister(&s),
    });
    let Err(e) = done else { return Ok(settings) };
    plugins.set_setting(plugin, vault, key, before)?;
    let (doing, onto) = if on { ("putting", "on") } else { ("taking", "off") };
    Err(Error::External {
        command: format!("{doing} the {plugin} plugin's {name} schedule {onto} this computer's scheduler"),
        message: format!("{e:#}"),
    })
}

/// One schedule as this computer's scheduler has it.
struct Job {
    /// What it's known by there: `locallibrary.schedule.PLUGIN.NAME.VAULT`, as each scheduler
    /// takes it, VAULT a short hash of the vault's folder.
    id: String,
    every_hours: u32,
    title: String,
    /// What each run runs, the executable left out (it's found when it's registered).
    args: Vec<String>,
}

impl Job {
    fn new(plugin: &str, schedule: &Schedule, vault: &Path) -> Job {
        Job {
            id: format!("locallibrary.schedule.{plugin}.{}.{}", schedule.name, autostart::vault_id(vault)),
            every_hours: schedule.every_hours,
            title: schedule.title.clone(),
            args: args(vault, plugin, &schedule.command),
        }
    }

    fn register(&self, s: &Scheduler) -> anyhow::Result<()> {
        let command: Vec<String> = s.program()?.into_iter().chain(self.args.iter().cloned()).collect();
        match s.os {
            "windows" => {
                let create = schtasks_create(&self.task(), &command, self.every_hours, &s.user);
                s.run("schtasks", &create.iter().map(String::as_str).collect::<Vec<_>>())
            }
            "macos" => {
                let path = self.plist_path(&s.home);
                let log = s.home.join("Library/Logs").join(format!("{}.log", self.id));
                write(&path, &plist(&self.label(), &command, self.every_hours, &log))?;
                // One already there (turned on before) is replaced.
                let _ = s.run("launchctl", &["bootout", &self.launchd_target(s.uid)]);
                s.run("launchctl", &["bootstrap", &format!("gui/{}", s.uid), &path.display().to_string()])
            }
            _ => {
                write(&s.systemd.join(format!("{}.service", self.id)), &service(&self.title, &command))?;
                write(&s.systemd.join(format!("{}.timer", self.id)), &timer(&self.title, self.every_hours))?;
                s.run("systemctl", &["--user", "daemon-reload"])?;
                s.run("systemctl", &["--user", "enable", "--now", &format!("{}.timer", self.id)])
            }
        }
    }

    /// Takes it off; one that isn't there is off already.
    fn unregister(&self, s: &Scheduler) -> anyhow::Result<()> {
        match s.os {
            "windows" => {
                let task = self.task();
                if s.run("schtasks", &["/Query", "/TN", &task]).is_err() {
                    return Ok(());
                }
                s.run("schtasks", &["/Delete", "/F", "/TN", &task])
            }
            "macos" => {
                let _ = s.run("launchctl", &["bootout", &self.launchd_target(s.uid)]);
                remove(&self.plist_path(&s.home))
            }
            _ => {
                let timer = s.systemd.join(format!("{}.timer", self.id));
                if timer.exists() {
                    s.run("systemctl", &["--user", "disable", "--now", &format!("{}.timer", self.id)])?;
                }
                remove(&timer)?;
                remove(&s.systemd.join(format!("{}.service", self.id)))?;
                s.run("systemctl", &["--user", "daemon-reload"])
            }
        }
    }

    /// launchd's label: reverse-DNS, as the watch agent's.
    fn label(&self) -> String {
        format!("local.{}", self.id)
    }

    fn launchd_target(&self, uid: u32) -> String {
        format!("gui/{uid}/{}", self.label())
    }

    fn plist_path(&self, home: &Path) -> PathBuf {
        home.join("Library/LaunchAgents").join(format!("{}.plist", self.label()))
    }

    /// Task Scheduler's name: in a folder of locallibrary's own.
    fn task(&self) -> String {
        format!("\\locallibrary\\{}", self.id.trim_start_matches("locallibrary."))
    }
}

/// What a scheduled run runs after the executable: the schedule's command, once, in `vault`
/// (given, since a scheduled run has none of the terminal's environment).
fn args(vault: &Path, plugin: &str, command: &str) -> Vec<String> {
    ["--vault".to_string(), vault.display().to_string(), plugin.into(), command.into()].into()
}

fn write(path: &Path, text: &str) -> anyhow::Result<()> {
    let dir = path.parent().expect("a file in a folder");
    std::fs::create_dir_all(dir).with_context(|| format!("creating {}", dir.display()))?;
    std::fs::write(path, text).with_context(|| format!("writing {}", path.display()))
}

fn remove(path: &Path) -> anyhow::Result<()> {
    match std::fs::remove_file(path) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
            Err(e).with_context(|| format!("removing {}", path.display()))
        }
        _ => Ok(()),
    }
}

/// A launchd agent running `command` (the executable first) every `hours`, logging to `log`.
/// launchd runs one it missed while the Mac slept once it wakes.
fn plist(label: &str, command: &[String], hours: u32, log: &Path) -> String {
    let arguments: String = command.iter().map(|a| format!("    <string>{}</string>\n", autostart::xml(a))).collect();
    let (label, log, seconds) = (autostart::xml(label), autostart::xml(&log.display().to_string()), hours * 3600);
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
  <key>StartInterval</key>
  <integer>{seconds}</integer>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>{log}</string>
  <key>StandardErrorPath</key>
  <string>{log}</string>
</dict>
</plist>
"#
    )
}

/// The systemd user service a timer starts: `command` (the executable first), once.
fn service(title: &str, command: &[String]) -> String {
    let command: Vec<String> = command.iter().map(|a| autostart::systemd_quoted(a)).collect();
    format!(
        "[Unit]\nDescription=locallibrary: {}\n\n[Service]\nType=oneshot\nExecStart={}\n",
        one_line(title),
        command.join(" ")
    )
}

/// The systemd user timer starting its service `hours` after the session starts, then `hours`
/// after each run.
fn timer(title: &str, hours: u32) -> String {
    format!(
        "[Unit]\nDescription=locallibrary: {}\n\n[Timer]\nOnStartupSec={hours}h\nOnUnitActiveSec={hours}h\n\n\
         [Install]\nWantedBy=timers.target\n",
        one_line(title)
    )
}

/// A title on one line, as a unit's `Description` must be, with systemd's specifiers left as they are.
fn one_line(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").replace('%', "%%")
}

/// `schtasks`' arguments creating (or replacing) the task `task` that runs `command` (the
/// executable first) every `hours` as `user`: hourly runs go up to 23 hours, so 24 is daily. It
/// runs whether `user` is logged on or not, with no password kept (`/NP`, an S4U logon), so it
/// runs out of sight: a task run only while they're logged on opens a console window each time,
/// which can take focus from rekordbox mid-set.
fn schtasks_create(task: &str, command: &[String], hours: u32, user: &str) -> Vec<String> {
    let (every, modifier) = match hours {
        24 => ("DAILY", 1),
        n => ("HOURLY", n),
    };
    let run: Vec<String> = command.iter().map(|a| windows_quoted(a)).collect();
    let (modifier, run) = (modifier.to_string(), run.join(" "));
    ["/Create", "/F", "/TN", task, "/SC", every, "/MO", &modifier, "/TR", &run, "/RU", user, "/NP"]
        .map(String::from)
        .into()
}

/// `s` as one argument of a Windows command line: in quotes when it's empty or has whitespace or
/// a quote (each quote, and the backslashes before one, escaped as the C runtime reads them).
fn windows_quoted(s: &str) -> String {
    if !s.is_empty() && !s.contains(|c: char| c.is_whitespace() || c == '"') {
        return s.to_string();
    }
    let mut out = String::from("\"");
    let mut slashes = 0;
    for c in s.chars() {
        match c {
            '\\' => slashes += 1,
            // The backslashes before it doubled, and its own.
            '"' => {
                out.extend(std::iter::repeat_n('\\', slashes + 1));
                slashes = 0;
            }
            _ => slashes = 0,
        }
        out.push(c);
    }
    out.extend(std::iter::repeat_n('\\', slashes));
    out.push('"');
    out
}

#[cfg(test)]
mod tests;
