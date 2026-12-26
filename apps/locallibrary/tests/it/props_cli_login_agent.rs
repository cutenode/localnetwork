//! Property tests of `locallibrary watch --install` and `--uninstall`: the login agent (a launchd
//! agent on macOS, a systemd user service on Linux) written into a home folder of the test's own,
//! with `launchctl` and `systemctl` stand-ins that note what they're asked and fail when told to.
//! The real launchd and systemd are never reached: the stand-ins are the only programs on `PATH`.
//! Installing runs without `LOCALLIBRARY_VOLUMES`, which it refuses, and looks at no drive.

#![cfg(any(target_os = "macos", target_os = "linux"))]

use std::path::{Path, PathBuf};

use hegel::TestCase;
use hegel::generators as gs;
use serde_json::Value;

use crate::support::{Env, Run, path, set_mode};

/// The short name `watch --install` gives the agent of the vault at `vault`.
fn vault_id(vault: &Path) -> String {
    blake3::hash(path(vault).as_bytes()).to_hex()[..8].to_string()
}

/// The service manager's command line tool on this system.
const TOOL: &str = if cfg!(target_os = "macos") { "launchctl" } else { "systemctl" };

/// A folder holding only stand-ins for `launchctl` and `systemctl`: each notes its arguments as a
/// line of `calls`, and fails (saying so on stderr) when its first word that isn't a flag is a
/// line of `fail`.
struct Tools {
    bin: PathBuf,
    calls: PathBuf,
    fail: PathBuf,
}

impl Tools {
    fn new(fx: &Env) -> Tools {
        let bin = fx.outside("bin");
        std::fs::create_dir(&bin).unwrap();
        let (calls, fail) = (fx.outside("calls"), fx.outside("fail"));
        for tool in ["launchctl", "systemctl"] {
            let script = format!(
                // Only the shell's own commands: nothing else is on `PATH`.
                "#!/bin/sh\necho \"{tool} $*\" >> '{calls}'\nfor a in \"$@\"; do case \"$a\" in --*) ;; *) verb=$a; break ;; \
                 esac; done\nwhile read -r f; do if [ \"$f\" = \"$verb\" ]; then echo \"$verb refused\" >&2; exit 1; fi; \
                 done < '{fail}'\n",
                calls = path(&calls),
                fail = path(&fail),
            );
            std::fs::write(bin.join(tool), script).unwrap();
            set_mode(&bin.join(tool), 0o755);
        }
        Tools { bin, calls, fail }
    }

    /// What the tools were asked since the last time, a line each.
    fn take(&self) -> Vec<String> {
        let calls = std::fs::read_to_string(&self.calls).unwrap_or_default();
        let _ = std::fs::remove_file(&self.calls);
        calls.lines().map(String::from).collect()
    }
}

/// Where the definition of the agent of the vault `id` names goes, for a home `home` and (on
/// Linux) `XDG_CONFIG_HOME` `config`.
fn definition(home: &Path, config: Option<&Path>, id: &str) -> PathBuf {
    if cfg!(target_os = "macos") {
        return home.join(format!("Library/LaunchAgents/local.locallibrary.watch.{id}.plist"));
    }
    let config = config.map_or_else(|| home.join(".config"), Path::to_path_buf);
    config.join(format!("systemd/user/locallibrary-watch-{id}.service"))
}

/// The arguments the agent runs `locallibrary` with, read back out of its definition.
fn agent_arguments(text: &str) -> Vec<String> {
    if cfg!(target_os = "macos") {
        let array = &text[text.find("<array>\n").unwrap() + 8..text.find("  </array>").unwrap()];
        return array
            .lines()
            .map(|l| l.trim().trim_start_matches("<string>").trim_end_matches("</string>").replace("&amp;", "&"))
            .skip(1)
            .collect();
    }
    let line = text.lines().find_map(|l| l.strip_prefix("ExecStart=")).unwrap();
    line.split("\" \"").map(|w| w.trim_matches('"').to_string()).skip(1).collect()
}

/// What `watch --install` prints, without `--json`, once the agent of the vault at `vault` is
/// running for a home `home`: that drives are saved, where it logs, and how to stop that vault's.
fn installed_message(home: &Path, vault: &Path) -> String {
    let id = vault_id(vault);
    let log = match cfg!(target_os = "macos") {
        true => path(&home.join(format!("Library/Logs/locallibrary-watch-{id}.log"))).to_string(),
        false => format!("journalctl --user -u locallibrary-watch-{id}.service"),
    };
    let stop = locallibrary::command_line::locallibrary(&["--vault", path(vault), "watch", "--uninstall"]);
    format!(
        "✓ Drives are now saved into the vault as they're plugged in, whenever you're logged in\n  log: \
         {log}; `{stop}` stops it\n"
    )
}

/// What `watch --install` and `--uninstall` ask the service manager, in order: the verbs.
fn verbs(calls: &[String]) -> Vec<String> {
    calls.iter().map(|c| c.split(' ').skip(1).find(|w| !w.starts_with("--")).unwrap_or_default().to_string()).collect()
}

/// Installing and uninstalling the login agent in any order, with any settle time and with or
/// without syncing the group, printed or as JSON, while the service manager takes or refuses
/// each step: installing writes the definition running `watch --pull` with the options asked for
/// and starts it (stopping one that was running first on macOS; reloading, enabling and restarting
/// it on Linux), failing on the first step refused but a stop, with the file left written;
/// uninstalling stops it and removes the file (only saying there was nothing when none was there),
/// failing where a step is refused; and what's printed says what the JSON does.
#[hegel::test(test_cases = 8)]
fn prop_the_login_agent_runs_watch_as_asked(tc: TestCase) {
    let fx = Env::new();
    let tools = Tools::new(&fx);
    let home = fx.outside("home");
    std::fs::create_dir(&home).unwrap();
    let config = tc.draw(gs::booleans()).then(|| fx.outside("config"));
    let id = vault_id(&fx.vault);
    let file = definition(&home, config.as_deref(), &id);
    let run = |args: &[&str]| -> Run {
        let mut c = fx.command();
        c.env("HOME", &home).env("PATH", &tools.bin).env_remove("XDG_CONFIG_HOME").env_remove("LOCALLIBRARY_VOLUMES");
        c.args(args);
        if let Some(config) = &config {
            c.env("XDG_CONFIG_HOME", config);
        }
        let out = c.output().unwrap();
        Run {
            out: String::from_utf8(out.stdout).unwrap(),
            err: String::from_utf8(out.stderr).unwrap(),
            code: out.status.code().unwrap(),
        }
    };
    let manager_steps: &[&str] = if cfg!(target_os = "macos") {
        &["bootout", "bootstrap"]
    } else {
        &["daemon-reload", "enable", "restart", "disable"]
    };

    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(4)) {
        let refused: Vec<&str> = tc.draw(gs::subsequences(manager_steps.to_vec()));
        std::fs::write(&tools.fail, refused.iter().map(|v| format!("{v}\n")).collect::<String>()).unwrap();
        let json = tc.draw(gs::booleans());
        let was = file.exists();
        let install = tc.draw(gs::weighted_booleans(0.6));
        let mut args = if json { vec!["--json", "watch"] } else { vec!["watch"] };
        let settle = tc.draw(gs::sampled_from(&[None, Some("5"), Some("0"), Some("30")][..]));
        let no_sync = tc.draw(gs::booleans());
        if install {
            args.push("--install");
            if let Some(s) = settle {
                args.extend(["--settle", s]);
            }
            if no_sync {
                args.push("--no-sync-group");
            }
        } else {
            args.push("--uninstall");
        }
        let r = run(&args);
        // On macOS installing first has launchd make the copy the agent runs (`launchd.rs`); the
        // tool here makes none, so the agent runs this executable.
        let (copying, calls): (Vec<String>, Vec<String>) =
            tools.take().into_iter().partition(|c| c.contains("local.locallibrary.copy"));
        assert_eq!(!copying.is_empty(), install && cfg!(target_os = "macos"), "{copying:?}");
        let said =
            format!("{args:?} with {refused:?} refused exited {}\n{}\n{}\ncalls: {calls:?}", r.code, r.out, r.err);
        assert!(calls.iter().all(|c| c.starts_with(TOOL)), "{said}");
        let asked = verbs(&calls);
        // The steps each command takes, up to the first refused one that isn't a stop of an
        // agent that may not be running.
        let steps: &[&str] = match (install, cfg!(target_os = "macos")) {
            (true, true) => &["bootout", "bootstrap"],
            (true, false) => &["daemon-reload", "enable", "restart"],
            (false, _) if !was => &[],
            (false, true) => &["bootout"],
            (false, false) => &["disable", "daemon-reload"],
        };
        let failed = steps.iter().position(|s| refused.contains(s) && *s != "bootout");
        let taken = &steps[..failed.map_or(steps.len(), |f| f + 1)];
        assert_eq!(asked, taken, "{said}");

        if let Some(f) = failed {
            assert_eq!(r.code, 1, "{said}");
            let message = match json {
                true => {
                    serde_json::from_str::<Value>(&r.out).unwrap()["error"]["message"].as_str().unwrap().to_string()
                }
                false => r.err.clone(),
            };
            assert!(message.contains(&format!("{} refused", steps[f])), "{said}");
            assert!(message.contains(&format!("`{TOOL} ")) && message.contains("failed"), "{said}");
            // Installing wrote the file before starting it; uninstalling on Linux removes it
            // between disabling and reloading.
            let there = install || (steps[f] == "disable");
            assert_eq!(file.exists(), there, "{said}");
            continue;
        }
        assert_eq!(r.code, 0, "{said}");
        if !install {
            assert!(!file.exists(), "{said}");
            match json {
                true => {
                    let v: Value = serde_json::from_str(&r.out).unwrap();
                    let gone = if was { Value::from(path(&file)) } else { Value::Null };
                    assert_eq!(v["report"]["uninstalled"], gone, "{said}");
                }
                false if was => assert_eq!(r.out, "✓ Drives are no longer saved as they're plugged in\n", "{said}"),
                false => assert_eq!(r.out, "`watch` wasn't set to run at log in\n", "{said}"),
            }
            continue;
        }
        let text = std::fs::read_to_string(&file).unwrap_or_else(|e| panic!("{e}: {said}"));
        let mut want = vec!["--vault".to_string(), path(&fx.vault).to_string(), "watch".into(), "--pull".into()];
        if !no_sync {
            want.push("--sync-group".into());
        }
        if let Some(s) = settle.filter(|s| *s != "5") {
            want.extend(["--settle".into(), s.into()]);
        }
        assert_eq!(agent_arguments(&text), want, "{text}\n{said}");
        if cfg!(target_os = "macos") {
            let target = calls[1].rsplit(' ').next().unwrap();
            assert_eq!(target, path(&file), "{said}");
            assert!(calls[0].ends_with(&format!("/local.locallibrary.watch.{id}")), "{said}");
        }
        match json {
            true => {
                let v: Value = serde_json::from_str(&r.out).unwrap();
                assert_eq!(v["report"]["installed"], path(&file), "{said}");
                assert_eq!(v["report"]["command"], serde_json::json!(want), "{said}");
            }
            false => assert_eq!(r.out, installed_message(&home, &fx.vault), "{said}"),
        }
    }
}

/// Printed rather than as JSON, with the service manager taking every step, `watch --install`
/// says where the agent logs and how to stop it, naming the vault it watches. The property above
/// draws this case only now and then.
#[test]
fn installing_says_where_the_agent_logs() {
    let fx = Env::new();
    let tools = Tools::new(&fx);
    std::fs::write(&tools.fail, "").unwrap();
    let home = fx.outside("home");
    std::fs::create_dir(&home).unwrap();
    let mut command = fx.command();
    command.env("HOME", &home).env("PATH", &tools.bin).env_remove("XDG_CONFIG_HOME").env_remove("LOCALLIBRARY_VOLUMES");
    let out = command.args(["watch", "--install"]).output().unwrap();
    let (stdout, stderr) = (String::from_utf8(out.stdout).unwrap(), String::from_utf8_lossy(&out.stderr));
    assert_eq!(out.status.code(), Some(0), "{stdout}{stderr}");
    assert_eq!(stdout, installed_message(&home, &fx.vault), "{stderr}");
    assert!(definition(&home, None, &vault_id(&fx.vault)).exists(), "{stdout}");
}

/// `setup --watch` installs the login agent as its last step, as `watch --install` would, and its
/// report says where and what it runs. Without `LOCALLIBRARY_VOLUMES`, the drive is found where
/// the vault last saw it, and it's named, so no drive of this machine's is set up.
#[test]
fn setup_installs_the_login_agent_when_asked() {
    let fx = Env::new();
    let tools = Tools::new(&fx);
    std::fs::write(&tools.fail, "").unwrap();
    let home = fx.outside("home");
    std::fs::create_dir(&home).unwrap();
    let drive = fx.pulled("Main");
    let mut command = fx.command();
    command.env("HOME", &home).env("PATH", &tools.bin).env_remove("XDG_CONFIG_HOME").env_remove("LOCALLIBRARY_VOLUMES");
    let args = ["--json", "--yes", "setup", path(&drive), "--export", "Main", "--no-settings", "--watch"];
    let out = command.args(args).output().unwrap();
    let (stdout, stderr) = (String::from_utf8(out.stdout).unwrap(), String::from_utf8_lossy(&out.stderr));
    assert_eq!(out.status.code(), Some(0), "{stdout}{stderr}");
    let v: Value = serde_json::from_str(&stdout).unwrap();
    let steps = v["report"]["steps"].as_array().unwrap();
    let file = definition(&home, None, &vault_id(&fx.vault));
    let want = ["--vault", path(&fx.vault), "watch", "--pull", "--sync-group"];
    assert_eq!(
        steps.last().unwrap(),
        &serde_json::json!({ "step": "watch", "installed": path(&file), "command": want })
    );
    assert_eq!(agent_arguments(&std::fs::read_to_string(&file).unwrap()), want);
}

/// While `LOCALLIBRARY_VOLUMES` hides this machine's drives, the login agent isn't installed: the
/// service manager would run it without the switch, on the machine's own drives. `watch --install`
/// is refused, as is `setup --watch` before it changes anything, and neither asks the service
/// manager anything or writes a definition.
#[test]
fn the_login_agent_isnt_installed_while_drives_are_hidden() {
    let fx = Env::new();
    let tools = Tools::new(&fx);
    std::fs::write(&tools.fail, "").unwrap();
    let home = fx.outside("home");
    std::fs::create_dir(&home).unwrap();
    let drive = fx.drive("Main");
    let before = Env::files_in(&drive);
    for args in [&["watch", "--install"][..], &["--yes", "setup", "--export", "Main", "--no-settings", "--watch"]] {
        let mut command = fx.command();
        command.env("HOME", &home).env("PATH", &tools.bin).env_remove("XDG_CONFIG_HOME");
        let out = command.args(args).output().unwrap();
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(out.status.code(), Some(1), "{args:?}: {err}");
        assert!(err.contains("LOCALLIBRARY_VOLUMES is set, which hides this machine's drives"), "{args:?}: {err}");
        assert_eq!(tools.take(), Vec::<String>::new(), "{args:?}");
        for dir in ["Library/LaunchAgents", ".config/systemd"] {
            assert!(!home.join(dir).exists(), "{args:?}: {dir}");
        }
    }
    assert!(!fx.vault.exists());
    assert_eq!(Env::files_in(&drive), before);
}
