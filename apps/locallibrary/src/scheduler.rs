//! This computer's scheduler (launchd, systemd or Task Scheduler), where `watch --install` puts
//! its login agent and plugins their schedules, or one a test's thread records commands in.

use std::cell::RefCell;
use std::path::PathBuf;

use anyhow::{Context as _, bail};

use crate::autostart;

/// A scheduler as this thread's tests have it: the OS it's taken for, the home folder, executable
/// (as the OS names it), copy drive writes run from (macOS's, see `autostart::program`), user id a
/// launchd job names and user a Task Scheduler task runs as, and each command it was given (the
/// program first), recorded instead of run, failing those with the argument `refuses`.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Recorded {
    pub os: &'static str,
    pub home: PathBuf,
    pub exe: PathBuf,
    pub copy: Option<PathBuf>,
    pub uid: u32,
    pub user: String,
    pub commands: Vec<Vec<String>>,
    pub refuses: Option<&'static str>,
}

thread_local! {
    static THREAD_SCHEDULER: RefCell<Option<Recorded>> = const { RefCell::new(None) };
}

/// Jobs put on or taken off from this thread go to `recorded`, which records the scheduler's
/// commands instead of running them (`None`: this computer's scheduler, run). Answers what the
/// one before it recorded.
#[cfg(test)]
pub fn scheduler_on_this_thread(recorded: Option<Recorded>) -> Option<Recorded> {
    THREAD_SCHEDULER.with(|s| std::mem::replace(&mut *s.borrow_mut(), recorded))
}

/// Refused while `$LOCALLIBRARY_VOLUMES` (a test switch) hides this machine's drives: the
/// scheduler would run locallibrary without it, on the machine's own drives, long after the run
/// that put the job there.
pub fn allowed() -> anyhow::Result<()> {
    if locallibrary::device::volume_folders().is_some() {
        bail!(
            "LOCALLIBRARY_VOLUMES is set, which hides this machine's drives: this computer's scheduler would run \
             locallibrary without it, so nothing is put on it"
        );
    }
    Ok(())
}

/// Where a job is registered, and with what.
pub struct Scheduler {
    pub os: &'static str,
    pub home: PathBuf,
    pub uid: u32,
    /// Who a Task Scheduler task runs as (`DOMAIN\user`): the user turning it on.
    pub user: String,
    /// systemd's folder of user units.
    pub systemd: PathBuf,
    /// The executable and copy a recording one names, for [`Scheduler::program`].
    recorded: Option<(PathBuf, Option<PathBuf>)>,
}

impl Scheduler {
    /// This thread's: a recording one, or this computer's.
    pub fn here() -> anyhow::Result<Scheduler> {
        if let Some(r) = THREAD_SCHEDULER.with(|s| s.borrow().clone()) {
            let systemd = r.home.join(".config/systemd/user");
            let recorded = Some((r.exe, r.copy));
            return Ok(Scheduler { os: r.os, home: r.home, uid: r.uid, user: r.user, systemd, recorded });
        }
        let home = std::env::home_dir().context("no home folder")?;
        let config = std::env::var_os("XDG_CONFIG_HOME").map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
        // Task Scheduler's alone names a user.
        #[cfg(windows)]
        let user = windows_user()?;
        #[cfg(not(windows))]
        let user = String::new();
        Ok(Scheduler {
            os: std::env::consts::OS,
            // launchd's alone names the user.
            uid: if cfg!(unix) { autostart::uid() } else { 0 },
            user,
            systemd: config.join("systemd/user"),
            home,
            recorded: None,
        })
    }

    /// What a job starts, before its own arguments: [`autostart::agent_program`], or the
    /// recording one's executable as it would be.
    pub fn program(&self) -> anyhow::Result<Vec<String>> {
        match &self.recorded {
            Some((exe, copy)) => Ok(autostart::program(&autostart::lasting(exe), copy.as_deref())),
            None => autostart::agent_program(),
        }
    }

    /// Runs `program` with `args`, or records it.
    pub fn run(&self, program: &str, args: &[&str]) -> anyhow::Result<()> {
        let command = || std::iter::once(program).chain(args.iter().copied()).map(String::from).collect();
        let recorded = THREAD_SCHEDULER.with(|s| {
            s.borrow_mut().as_mut().map(|r| {
                r.commands.push(command());
                r.refuses.is_some_and(|refused| args.contains(&refused))
            })
        });
        match recorded {
            Some(false) => Ok(()),
            Some(true) => anyhow::bail!("`{program}` refused"),
            None => autostart::run(program, args),
        }
    }
}

/// Who's running this, as Task Scheduler names a user: `DOMAIN\user`, or the name alone without a
/// domain.
#[cfg(windows)]
fn windows_user() -> anyhow::Result<String> {
    let user = std::env::var("USERNAME").context("USERNAME isn't set, so who to run the task as isn't known")?;
    Ok(match std::env::var("USERDOMAIN") {
        Ok(domain) if !domain.is_empty() => format!("{domain}\\{user}"),
        _ => user,
    })
}
