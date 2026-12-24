use hegel::TestCase;
use hegel::generators as gs;

use locallibrary::error::Reason;
use locallibrary::flags::keys::REKORDBOX_BACKUP;

use super::*;
use crate::scheduler::{Recorded, scheduler_on_this_thread};

fn strings(a: &[&str]) -> Vec<String> {
    a.iter().map(|s| s.to_string()).collect()
}

/// A scheduled run is the schedule's command, once, in the vault it was turned on in, and each
/// vault's job is its own: named by a short hash of the vault's folder.
#[test]
fn a_run_is_the_command_in_its_vault() {
    assert_eq!(
        args(Path::new("/Users/dj/Music/vault"), "rekordbox-backup", "scheduled"),
        strings(&["--vault", "/Users/dj/Music/vault", "rekordbox-backup", "scheduled"])
    );
    let schedule =
        Schedule { name: "backup".into(), title: "Back up".into(), command: "scheduled".into(), every_hours: 1 };
    let job = |vault: &str| Job::new("rekordbox-backup", &schedule, Path::new(vault));
    let (one, again, other) = (job("/v"), job("/v"), job("/w"));
    let hash = one.id.strip_prefix("locallibrary.schedule.rekordbox-backup.backup.").unwrap();
    assert!(hash.len() == 8 && hash.chars().all(|c| c.is_ascii_hexdigit()), "{}", one.id);
    assert_eq!(one.id, again.id, "the same vault's");
    assert_ne!(one.id, other.id, "another vault's");
    assert_eq!(one.label(), format!("local.{}", one.id));
    assert_eq!(one.task(), format!("\\locallibrary\\schedule.rekordbox-backup.backup.{hash}"));
}

/// Turning rekordbox-backup's schedule on registers it with the scheduler of each OS, and off
/// takes it off: launchd's agent loaded and unloaded, systemd's timer enabled and disabled with
/// its units written and removed, Task Scheduler's task created and deleted. The commands are
/// recorded, not run.
#[cfg(feature = "account")]
#[test]
fn turning_a_schedule_on_and_off_tells_each_scheduler() {
    let plugins = crate::plugins::host().unwrap();
    for os in ["macos", "linux", "windows"] {
        let dir = tempfile::tempdir().unwrap();
        let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
        locallibrary::testing::flags_answered(vault.root(), &[REKORDBOX_BACKUP]);
        let home = dir.path().join("home");
        let exe = PathBuf::from("/bin/locallibrary");
        scheduler_on_this_thread(Some(Recorded {
            os,
            home: home.clone(),
            exe,
            uid: 501,
            user: "PC\\dj".into(),
            ..Recorded::default()
        }));
        let set = |on: bool| set_setting(plugins, "rekordbox-backup", &vault, "schedules.backup", Some(on.into()));
        assert_eq!(set(true).unwrap()["schedules.backup"], true, "{os}");
        let schedule = &plugins.manifest("rekordbox-backup").unwrap().contributes.schedules[0];
        let job = Job::new("rekordbox-backup", schedule, vault.root());
        let (id, label) = (job.id.clone(), job.label());
        let plist = home.join("Library/LaunchAgents").join(format!("{label}.plist"));
        let units = home.join(".config/systemd/user");
        let (service, timer) = (units.join(format!("{id}.service")), units.join(format!("{id}.timer")));
        let run = format!("/bin/locallibrary --vault {} rekordbox-backup scheduled", vault.root().display());
        let on: Vec<Vec<String>> = match os {
            "macos" => vec![
                strings(&["launchctl", "bootout", &format!("gui/501/{label}")]),
                strings(&["launchctl", "bootstrap", "gui/501", &plist.display().to_string()]),
            ],
            "linux" => vec![
                strings(&["systemctl", "--user", "daemon-reload"]),
                strings(&["systemctl", "--user", "enable", "--now", &format!("{id}.timer")]),
            ],
            _ => vec![strings(&[
                "schtasks",
                "/Create",
                "/F",
                "/TN",
                &job.task(),
                "/SC",
                "HOURLY",
                "/MO",
                "1",
                "/TR",
                &run,
                "/RU",
                "PC\\dj",
                "/NP",
            ])],
        };
        let recorded = scheduler_on_this_thread(Some(Recorded {
            os,
            home: home.clone(),
            exe: "/bin/locallibrary".into(),
            uid: 501,
            user: "PC\\dj".into(),
            ..Recorded::default()
        }));
        assert_eq!(recorded.unwrap().commands, on, "{os}");
        assert_eq!((plist.exists(), service.exists() && timer.exists()), (os == "macos", os == "linux"), "{os}");

        assert_eq!(set(false).unwrap()["schedules.backup"], false, "{os}");
        let off: Vec<Vec<String>> = match os {
            "macos" => vec![strings(&["launchctl", "bootout", &format!("gui/501/{label}")])],
            "linux" => vec![
                strings(&["systemctl", "--user", "disable", "--now", &format!("{id}.timer")]),
                strings(&["systemctl", "--user", "daemon-reload"]),
            ],
            _ => vec![
                strings(&["schtasks", "/Query", "/TN", &job.task()]),
                strings(&["schtasks", "/Delete", "/F", "/TN", &job.task()]),
            ],
        };
        assert_eq!(scheduler_on_this_thread(None).unwrap().commands, off, "{os}");
        assert!(!plist.exists() && !service.exists() && !timer.exists(), "{os}: left behind");
    }
}

/// A plugin locallibrary doesn't ship (one given with `--dev-plugin`) can't have a schedule
/// turned on, since a scheduled run wouldn't have it; nothing is registered.
#[test]
fn a_schedule_of_a_plugin_locallibrary_doesnt_ship_isnt_turned_on() {
    let plugins = crate::plugins::host().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    scheduler_on_this_thread(Some(Recorded { os: "linux", home: dir.path().join("home"), ..Recorded::default() }));
    let e = set_setting(plugins, "mine", &vault, "schedules.nightly", Some(true.into())).unwrap_err();
    assert_eq!(
        e.to_string(),
        "the mine plugin's schedules can't be turned on: a scheduled run has only the plugins locallibrary ships"
    );
    assert_eq!(scheduler_on_this_thread(None).unwrap().commands, Vec::<Vec<String>>::new());
}

/// Nor can one whose flag is off, as every scheduled run would only say it isn't available yet;
/// nothing is registered.
#[test]
fn a_schedule_of_a_plugin_its_flag_leaves_out_isnt_turned_on() {
    let plugins = crate::plugins::host().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    locallibrary::testing::flags_answered(vault.root(), &[]);
    scheduler_on_this_thread(Some(Recorded { os: "linux", home: dir.path().join("home"), ..Recorded::default() }));
    let e = set_setting(plugins, "rekordbox-backup", &vault, "schedules.backup", Some(true.into())).unwrap_err();
    let off = "the rekordbox-backup plugin isn't available yet (its flag rekordboxBackup is off)";
    assert_eq!((e.to_string().as_str(), e.reason()), (off, Some(Reason::Unavailable)));
    assert_eq!(scheduler_on_this_thread(None).unwrap().commands, Vec::<Vec<String>>::new());
    assert_eq!(plugins.settings("rekordbox-backup", Some(&vault)).unwrap()["schedules.backup"], false);
}

/// rekordbox-backup's schedule turned on or off in a vault in `dir`, its flag on, as a test's
/// scheduler has it ([`scheduler_on_this_thread`]), and the job it's registered as.
fn rekordbox_schedule(dir: &Path) -> (impl Fn(bool) -> Result<IndexMap<String, Value>>, Vault, Job) {
    let plugins = crate::plugins::host().unwrap();
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    locallibrary::testing::flags_answered(vault.root(), &[REKORDBOX_BACKUP]);
    let schedule = &plugins.manifest("rekordbox-backup").unwrap().contributes.schedules[0];
    let job = Job::new("rekordbox-backup", schedule, vault.root());
    let turned = vault.clone();
    let set = move |on: bool| set_setting(plugins, "rekordbox-backup", &turned, "schedules.backup", Some(on.into()));
    (set, vault, job)
}

/// A scheduler that refuses to take a schedule leaves it off, saying what it was doing and what
/// the scheduler said; one that can't take it off (here, a timer that can't be removed) leaves
/// it on the same way.
#[cfg(feature = "account")]
#[test]
fn a_schedule_the_scheduler_refuses_stays_as_it_was() {
    let dir = tempfile::tempdir().unwrap();
    let (set, vault, job) = rekordbox_schedule(dir.path());
    let setting = || crate::plugins::host().unwrap().settings("rekordbox-backup", Some(&vault)).unwrap();
    let home = dir.path().join("home");
    let linux = |refuses| Some(Recorded { os: "linux", home: home.clone(), refuses, ..Recorded::default() });
    scheduler_on_this_thread(linux(Some("enable")));
    let e = set(true).unwrap_err().to_string();
    let name = &crate::plugins::host().unwrap().manifest("rekordbox-backup").unwrap().contributes.schedules[0].name;
    let doing = format!("putting the rekordbox-backup plugin's {name} schedule on this computer's scheduler");
    assert!(e.contains(&doing) && e.contains("`systemctl` refused"), "{e}");
    assert_eq!(setting()["schedules.backup"], false);

    scheduler_on_this_thread(linux(None));
    set(true).unwrap();
    let timer = home.join(".config/systemd/user").join(format!("{}.timer", job.id));
    std::fs::remove_file(&timer).unwrap();
    std::fs::create_dir(&timer).unwrap();
    let e = set(false).unwrap_err().to_string();
    let doing = format!("taking the rekordbox-backup plugin's {name} schedule off this computer's scheduler");
    assert!(e.contains(&doing) && e.contains(&format!("removing {}", timer.display())), "{e}");
    assert_eq!(setting()["schedules.backup"], true);
}

/// A schedule the scheduler doesn't have (turned on elsewhere, or taken off by hand) is off
/// already: Task Scheduler is only asked for it, and systemd only reloaded.
#[test]
fn a_schedule_the_scheduler_hasnt_got_is_off_already() {
    let dir = tempfile::tempdir().unwrap();
    let (set, _vault, job) = rekordbox_schedule(dir.path());
    let home = dir.path().join("home");
    let asked = [
        ("windows", Some("/Query"), strings(&["schtasks", "/Query", "/TN", &job.task()])),
        ("linux", None, strings(&["systemctl", "--user", "daemon-reload"])),
    ];
    for (os, refuses, asked) in asked {
        scheduler_on_this_thread(Some(Recorded { os, home: home.clone(), refuses, ..Recorded::default() }));
        assert_eq!(set(false).unwrap()["schedules.backup"], false, "{os}");
        assert_eq!(scheduler_on_this_thread(None).unwrap().commands, [asked], "{os}");
    }
}

/// Regression (LOC-1048): turned on from Homebrew's version folder (as Linux names the
/// executable), a schedule ran that folder, which the next `brew upgrade` removes, so it stopped
/// running. It runs Homebrew's link to the version installed instead.
#[cfg(feature = "account")]
#[test]
fn a_schedule_runs_the_executable_upgrades_keep() {
    let dir = tempfile::tempdir().unwrap();
    let (set, _vault, job) = rekordbox_schedule(dir.path());
    let home = dir.path().join("home");
    let exe =
        dir.path().join("homebrew").join("Cellar").join("locallibrary").join("0.1.0").join("bin").join("locallibrary");
    let opt = dir.path().join("homebrew").join("opt").join("locallibrary").join("bin").join("locallibrary");
    std::fs::create_dir_all(opt.parent().unwrap()).unwrap();
    std::fs::write(&opt, b"").unwrap();
    scheduler_on_this_thread(Some(Recorded { os: "linux", home: home.clone(), exe, ..Recorded::default() }));
    set(true).unwrap();
    let service = home.join(".config/systemd/user").join(format!("{}.service", job.id));
    let service = std::fs::read_to_string(service).unwrap();
    let runs = format!("ExecStart={} ", autostart::systemd_quoted(&opt.display().to_string()));
    assert!(service.contains(&runs), "{service}");
}

/// Regression (LOC-1048): on macOS a schedule ran the copy drive writes run from, which only a
/// later drive write made again, so after `brew upgrade` it ran the old version. Its launchd job
/// makes the copy again from the executable upgrades keep when it isn't that executable's bytes,
/// then runs it; when the copy can't be written, it runs the executable itself.
#[cfg(unix)]
#[cfg(feature = "account")]
#[test]
fn a_macos_schedule_runs_the_version_installed() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let (set, vault, job) = rekordbox_schedule(dir.path());
    let home = dir.path().join("home");
    let exe = dir.path().join("homebrew/Cellar/locallibrary/0.2.0/bin/locallibrary");
    let opt = dir.path().join("homebrew/opt/locallibrary/bin/locallibrary");
    let copy = dir.path().join("launchd/bin/locallibrary");
    for (path, said) in [(&opt, "new"), (&copy, "old")] {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, format!("#!/bin/sh\necho \"{said} $0 $*\"\n")).unwrap();
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    let recorded = Recorded { os: "macos", home: home.clone(), exe, copy: Some(copy.clone()), ..Recorded::default() };
    scheduler_on_this_thread(Some(recorded));
    set(true).unwrap();
    let plist = std::fs::read_to_string(job.plist_path(&home)).unwrap();
    let array = &plist[plist.find("<array>\n").unwrap() + 8..plist.find("  </array>").unwrap()];
    let command: Vec<String> = array
        .lines()
        .map(|l| l.trim().trim_start_matches("<string>").trim_end_matches("</string>"))
        .map(|a| a.replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&"))
        .collect();
    let run = || {
        let out = std::process::Command::new(&command[0]).args(&command[1..]).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8(out.stdout).unwrap()
    };
    let scheduled = format!("--vault {} rekordbox-backup scheduled\n", vault.root().display());
    assert_eq!(run(), format!("new {} {scheduled}", copy.display()), "the copy, made again");
    assert_eq!(std::fs::read(&copy).unwrap(), std::fs::read(&opt).unwrap());
    assert_eq!(std::fs::metadata(&copy).unwrap().permissions().mode() & 0o777, 0o700);

    std::fs::remove_file(&copy).unwrap();
    std::fs::set_permissions(copy.parent().unwrap(), std::fs::Permissions::from_mode(0o500)).unwrap();
    assert_eq!(run(), format!("new {} {scheduled}", opt.display()), "the executable, as no copy can be made");
}

/// This computer's own scheduler, with stand-ins for `launchctl` and `systemctl` (the only
/// programs on `PATH`, noting what they're asked) and a home folder of the test's own: turning a
/// schedule on registers it there, and off takes it off.
#[cfg(any(target_os = "macos", target_os = "linux"))]
#[cfg(feature = "account")]
#[test]
fn a_schedule_goes_on_this_computers_scheduler() {
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::tempdir().unwrap();
    let (set, _vault, job) = rekordbox_schedule(dir.path());
    let (home, bin, calls) = (dir.path().join("home"), dir.path().join("bin"), dir.path().join("calls"));
    std::fs::create_dir_all(&bin).unwrap();
    for tool in ["launchctl", "systemctl"] {
        std::fs::write(bin.join(tool), format!("#!/bin/sh\necho \"{tool} $*\" >> '{}'\n", calls.display())).unwrap();
        std::fs::set_permissions(bin.join(tool), std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    // SAFETY: nextest runs each test in a process of its own.
    unsafe {
        std::env::set_var("HOME", &home);
        std::env::set_var("PATH", &bin);
        std::env::remove_var("XDG_CONFIG_HOME");
    }
    set(true).unwrap();
    let (registered, started) = match cfg!(target_os = "macos") {
        true => {
            let plist = home.join(format!("Library/LaunchAgents/{}.plist", job.label()));
            let started = format!("launchctl bootstrap gui/{} {}", autostart::uid(), plist.display());
            (plist, started)
        }
        false => {
            let timer = home.join(format!(".config/systemd/user/{}.timer", job.id));
            (timer, format!("systemctl --user enable --now {}.timer", job.id))
        }
    };
    let asked = std::fs::read_to_string(&calls).unwrap();
    assert!(registered.exists() && asked.contains(&started), "{asked}");
    set(false).unwrap();
    assert!(!registered.exists());
}

/// The launchd agent runs the command every so many hours, its text escaped, and logs where it's
/// told; it isn't kept alive or run at log in, as the watch agent is.
#[test]
fn the_launchd_agent_runs_every_so_many_hours() {
    let command = strings(&["/Users/r&b/bin/locallibrary", "--vault", "/Volumes/<NAS>", "p", "c"]);
    let p = plist("local.locallibrary.schedule.p.s", &command, 6, Path::new("/Users/r&b/Library/Logs/s.log"));
    assert!(p.contains("<key>Label</key>\n  <string>local.locallibrary.schedule.p.s</string>"), "{p}");
    assert!(p.contains(
        "    <string>/Users/r&amp;b/bin/locallibrary</string>\n    <string>--vault</string>\n    \
         <string>/Volumes/&lt;NAS&gt;</string>\n    <string>p</string>\n    <string>c</string>\n  </array>"
    ));
    assert!(p.contains("<key>StartInterval</key>\n  <integer>21600</integer>"), "{p}");
    assert!(p.contains("<key>StandardErrorPath</key>\n  <string>/Users/r&amp;b/Library/Logs/s.log"), "{p}");
    assert!(!p.contains("KeepAlive") && !p.contains("RunAtLoad"), "{p}");
}

/// The systemd timer starts a one-shot service every so many hours, each argument quoted.
#[test]
fn the_systemd_timer_starts_a_one_shot_service() {
    let s = service("Back up 100%", &strings(&["/home/dj/bin/locallibrary", "--vault", "/mnt/$HOME vault", "p", "c"]));
    assert!(s.contains("Description=locallibrary: Back up 100%%\n"), "{s}");
    assert!(s.contains("Type=oneshot\n"), "{s}");
    assert!(s.contains(r#"ExecStart="/home/dj/bin/locallibrary" "--vault" "/mnt/$$HOME vault" "p" "c""#), "{s}");
    let t = timer("Back up\nweekly", 3);
    assert!(t.contains("Description=locallibrary: Back up weekly\n"), "{t}");
    assert!(t.contains("OnStartupSec=3h\nOnUnitActiveSec=3h\n"), "{t}");
    assert!(t.contains("WantedBy=timers.target"), "{t}");
}

/// Task Scheduler runs it hourly up to 23 hours apart, and daily at 24, replacing a task of the
/// same name, as the user turning it on with no password kept, so it runs out of sight; a path
/// with a space is quoted.
#[test]
fn the_task_runs_hourly_or_daily() {
    let command = strings(&["C:\\Program Files\\locallibrary\\locallibrary.exe", "--vault", "C:\\v", "p", "c"]);
    let hourly = schtasks_create("\\locallibrary\\schedule.p.s", &command, 6, "PC\\dj");
    let run = "\"C:\\Program Files\\locallibrary\\locallibrary.exe\" --vault C:\\v p c";
    let task = "\\locallibrary\\schedule.p.s";
    assert_eq!(
        hourly,
        strings(&["/Create", "/F", "/TN", task, "/SC", "HOURLY", "/MO", "6", "/TR", run, "/RU", "PC\\dj", "/NP"])
    );
    let daily = schtasks_create("t", &command, 24, "dj");
    assert_eq!(daily[4..8], strings(&["/SC", "DAILY", "/MO", "1"]));
}

/// For any text, quoted as a Windows command line argument and read back as the C runtime reads
/// one (`CommandLineToArgvW`'s rules), it's that text again.
#[hegel::test(test_cases = 200)]
fn prop_a_windows_argument_reads_back_as_it_was(tc: TestCase) {
    let s: String = tc.draw(gs::text());
    let quoted = windows_quoted(&s);
    assert_eq!(read_windows_argument(&quoted), s, "{quoted}");
}

/// For any OS, vault folder, executable and user id, rekordbox-backup's schedule turned on (once,
/// or again over itself) runs its command in that vault, and turned off takes off everything
/// turning it on put there.
#[cfg(feature = "account")]
#[hegel::test(test_cases = 30)]
fn prop_a_schedule_turned_on_then_off_leaves_nothing_behind(tc: TestCase) {
    let os = tc.draw(gs::sampled_from(&["macos", "linux", "windows"][..]));
    // Folder names this computer can make: Windows refuses quotes and angle brackets, and trims a
    // trailing space, so the vault below it would be in a folder that isn't there.
    let alphabet = if cfg!(windows) { "ab &%$日" } else { "ab &<>%$\"\\日" };
    let folder = tc.draw(gs::text().alphabet(alphabet).min_size(1).max_size(12));
    tc.assume(!(cfg!(windows) && folder.ends_with(' ')));
    let exe = tc.draw(gs::sampled_from(&["/bin/locallibrary", "/opt/my apps/locallibrary"][..]));
    let uid = tc.draw(gs::integers::<u32>().max_value(65535));
    let times = tc.draw(gs::integers::<usize>().min_value(1).max_value(2));
    let dir = tempfile::tempdir().unwrap();
    let parent = dir.path().join(folder);
    let (set, vault, job) = rekordbox_schedule(&parent);
    let home = dir.path().join("home");
    let recorder = || {
        let user = "PC\\dj".into();
        Some(Recorded { os, home: home.clone(), exe: exe.into(), uid, user, ..Recorded::default() })
    };
    scheduler_on_this_thread(recorder());
    for _ in 0..times {
        assert_eq!(set(true).unwrap()["schedules.backup"], true, "{os}");
    }
    let (root, task, label) = (vault.root().display().to_string(), job.task(), job.label());
    let plist = job.plist_path(&home);
    let units = home.join(".config/systemd/user");
    let (service, timer) = (units.join(format!("{}.service", job.id)), units.join(format!("{}.timer", job.id)));
    let on = scheduler_on_this_thread(recorder()).unwrap().commands;
    let last = on.last().unwrap();
    let (per_turn, written) = match os {
        "macos" => {
            let p = std::fs::read_to_string(&plist).unwrap();
            let runs = format!(
                "<string>--vault</string>\n    <string>{}</string>\n    <string>rekordbox-backup</string>",
                autostart::xml(&root)
            );
            assert!(p.contains(&runs), "{p}");
            assert_eq!(
                last,
                &strings(&["launchctl", "bootstrap", &format!("gui/{uid}"), &plist.display().to_string()])
            );
            (2, (true, false))
        }
        "linux" => {
            let s = std::fs::read_to_string(&service).unwrap();
            assert!(
                s.contains(&format!("\"--vault\" {} \"rekordbox-backup\" ", autostart::systemd_quoted(&root))),
                "{s}"
            );
            assert_eq!(last, &strings(&["systemctl", "--user", "enable", "--now", &format!("{}.timer", job.id)]));
            (2, (false, true))
        }
        _ => {
            assert_eq!(last[..5], strings(&["schtasks", "/Create", "/F", "/TN", &task]));
            let run = &last[last.iter().position(|a| a == "/TR").unwrap() + 1];
            assert!(run.contains(&format!(" --vault {} rekordbox-backup ", windows_quoted(&root))), "{run}");
            (1, (false, false))
        }
    };
    assert!(job.id.contains(".rekordbox-backup.") && task.contains(".rekordbox-backup."), "{}", job.id);
    assert_eq!(on.len(), per_turn * times, "{os}: each turn on registers it again, replacing it: {on:?}");
    assert_eq!((plist.exists(), service.exists() && timer.exists()), written, "{os}");

    assert_eq!(set(false).unwrap()["schedules.backup"], false, "{os}");
    let off = scheduler_on_this_thread(None).unwrap().commands;
    let taken_off = match os {
        "macos" => strings(&["launchctl", "bootout", &format!("gui/{uid}/{label}")]),
        "linux" => strings(&["systemctl", "--user", "disable", "--now", &format!("{}.timer", job.id)]),
        _ => strings(&["schtasks", "/Delete", "/F", "/TN", &task]),
    };
    assert!(off.contains(&taken_off), "{os}: {off:?}");
    assert!(!plist.exists() && !service.exists() && !timer.exists(), "{os}: left behind");
}

/// Whichever step the scheduler refuses, turning a schedule on or off leaves its setting as it
/// was, saying what it was doing and which program refused.
#[cfg(feature = "account")]
#[hegel::test(test_cases = 30)]
fn prop_a_refused_schedule_keeps_its_setting(tc: TestCase) {
    let refusals = [
        ("macos", "bootstrap", true),
        ("linux", "daemon-reload", true),
        ("linux", "enable", true),
        ("linux", "disable", false),
        ("windows", "/Create", true),
        ("windows", "/Delete", false),
    ];
    let (os, refuses, turning_on) = tc.draw(gs::sampled_from(&refusals[..]));
    let dir = tempfile::tempdir().unwrap();
    let (set, vault, _job) = rekordbox_schedule(dir.path());
    let home = dir.path().join("home");
    let recorder = |refuses| Some(Recorded { os, home: home.clone(), refuses, ..Recorded::default() });
    if !turning_on {
        scheduler_on_this_thread(recorder(None));
        set(true).unwrap();
    }
    scheduler_on_this_thread(recorder(Some(refuses)));
    let e = set(turning_on).unwrap_err().to_string();
    scheduler_on_this_thread(None);
    let doing = match turning_on {
        true => "putting the rekordbox-backup plugin's backup schedule on this computer's scheduler",
        false => "taking the rekordbox-backup plugin's backup schedule off this computer's scheduler",
    };
    let program = match os {
        "macos" => "launchctl",
        "linux" => "systemctl",
        _ => "schtasks",
    };
    assert!(e.contains(doing) && e.contains(&format!("`{program}` refused")), "{e}");
    let settings = crate::plugins::host().unwrap().settings("rekordbox-backup", Some(&vault)).unwrap();
    assert_eq!(settings["schedules.backup"], !turning_on, "{os} {refuses}");
}

/// A plugin locallibrary doesn't ship has no schedule turned on, whatever it's called; nothing is
/// registered.
#[hegel::test(test_cases = 20)]
fn prop_only_a_shipped_plugins_schedule_goes_on(tc: TestCase) {
    let plugin = tc.draw(gs::text().alphabet("abcdefghijklmnopqrstuvwxyz-").min_size(1).max_size(20));
    tc.assume(!crate::plugins::ships(&plugin));
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path()).unwrap();
    scheduler_on_this_thread(Some(Recorded { os: "linux", home: dir.path().join("home"), ..Recorded::default() }));
    let plugins = crate::plugins::host().unwrap();
    let e = set_setting(plugins, &plugin, &vault, "schedules.nightly", Some(true.into())).unwrap_err();
    assert!(e.to_string().starts_with(&format!("the {plugin} plugin's schedules can't be turned on")), "{e}");
    assert_eq!(scheduler_on_this_thread(None).unwrap().commands, Vec::<Vec<String>>::new());
}

/// For any title and every 1 to 24 hours, each scheduler's definition runs that often: Task
/// Scheduler hourly up to 23 and daily at 24. A systemd unit's description stays on its one line,
/// each `%` doubled so systemd reads none as a specifier.
#[hegel::test(test_cases = 100)]
fn prop_each_scheduler_runs_it_every_so_many_hours(tc: TestCase) {
    let hours = tc.draw(gs::integers::<u32>().min_value(1).max_value(24));
    let title = tc.draw(gs::text().max_size(30));
    let command = strings(&["/bin/locallibrary", "--vault", "/v", "p", "c"]);
    let p = plist("l", &command, hours, Path::new("/l.log"));
    assert!(p.contains(&format!("<key>StartInterval</key>\n  <integer>{}</integer>", hours * 3600)), "{p}");
    let every = match hours {
        24 => strings(&["/SC", "DAILY", "/MO", "1"]),
        n => strings(&["/SC", "HOURLY", "/MO", &n.to_string()]),
    };
    assert_eq!(schtasks_create("t", &command, hours, "dj")[4..8], every);
    let t = timer(&title, hours);
    assert!(t.contains(&format!("OnStartupSec={hours}h\nOnUnitActiveSec={hours}h\n")), "{t}");
    for unit in [t, service(&title, &command)] {
        let lines: Vec<&str> = unit.lines().collect();
        assert!(
            lines[0] == "[Unit]" && lines[1].starts_with("Description=locallibrary: ") && lines[2].is_empty(),
            "{unit}"
        );
        assert!(!lines[1].replace("%%", "").contains('%'), "{unit}");
    }
}

// Helpers

/// One argument of a Windows command line, read as the C runtime reads it.
fn read_windows_argument(s: &str) -> String {
    let chars: Vec<char> = s.chars().collect();
    let (mut out, mut quoted, mut i) = (String::new(), false, 0);
    while i < chars.len() {
        match chars[i] {
            '\\' => {
                let slashes = chars[i..].iter().take_while(|c| **c == '\\').count();
                i += slashes;
                if chars.get(i) == Some(&'"') {
                    out.extend(std::iter::repeat_n('\\', slashes / 2));
                    if slashes % 2 == 1 {
                        out.push('"');
                        i += 1;
                    }
                } else {
                    out.extend(std::iter::repeat_n('\\', slashes));
                }
                continue;
            }
            '"' => quoted = !quoted,
            c if c.is_whitespace() && !quoted => panic!("a second argument in {s:?}"),
            c => out.push(c),
        }
        i += 1;
    }
    out
}

/// On Windows, Task Scheduler keeps the task as it's made: it runs as the user turning it on,
/// whether they're logged on or not, with no password kept (an S4U logon), so a run opens no
/// window. This makes a real task and deletes it again, so only a Windows run (CI's) checks it.
#[cfg(windows)]
#[test]
fn a_windows_task_runs_out_of_sight() {
    let schedule = Schedule { name: "test".into(), title: "Test".into(), command: "scheduled".into(), every_hours: 1 };
    let dir = tempfile::tempdir().unwrap();
    let job = Job::new("locallibrary-test", &schedule, dir.path());
    let s = Scheduler::here().unwrap();
    job.register(&s).unwrap();
    let out = std::process::Command::new("schtasks").args(["/Query", "/TN", &job.task(), "/XML"]).output().unwrap();
    job.unregister(&s).unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    // schtasks writes the XML as UTF-16 to a pipe on some versions.
    let xml = match out.stdout.contains(&0) {
        true => String::from_utf16_lossy(
            &out.stdout.as_chunks().0.iter().map(|&c| u16::from_le_bytes(c)).collect::<Vec<_>>(),
        ),
        false => String::from_utf8_lossy(&out.stdout).into_owned(),
    };
    assert!(xml.contains("<LogonType>S4U</LogonType>"), "{xml}");
}

/// A vault given as a relative path (`--vault ./vault`) is scheduled by its absolute one: a
/// scheduled run starts in the scheduler's folder, and turning it off from another folder takes
/// off the same job.
#[test]
fn a_relative_vault_is_scheduled_by_its_absolute_path() {
    let dir = tempfile::tempdir().unwrap();
    std::env::set_current_dir(dir.path()).unwrap();
    let (set, _vault, _) = rekordbox_schedule(Path::new("."));
    let absolute = std::env::current_dir().unwrap().join("vault");
    let schedule = &crate::plugins::host().unwrap().manifest("rekordbox-backup").unwrap().contributes.schedules[0];
    let job = Job::new("rekordbox-backup", schedule, &absolute);
    let home = dir.path().join("home");
    scheduler_on_this_thread(Some(Recorded { os: "linux", home: home.clone(), ..Recorded::default() }));
    set(true).unwrap();
    let service = std::fs::read_to_string(home.join(format!(".config/systemd/user/{}.service", job.id))).unwrap();
    let vault = autostart::systemd_quoted(&absolute.display().to_string());
    assert!(service.contains(&format!("\"--vault\" {vault} ")), "{service}");
}

/// While `$LOCALLIBRARY_VOLUMES` hides this machine's drives, no schedule goes on the scheduler:
/// it's refused, saying why, the scheduler is asked nothing and the schedule stays off.
#[cfg(feature = "account")]
#[test]
fn no_schedule_goes_on_while_drives_are_hidden() {
    let dir = tempfile::tempdir().unwrap();
    let (set, vault, _) = rekordbox_schedule(dir.path());
    scheduler_on_this_thread(Some(Recorded { os: "linux", home: dir.path().join("home"), ..Recorded::default() }));
    locallibrary::testing::volumes_on_this_thread(Some(Vec::new()));
    let e = set(true).unwrap_err().to_string();
    locallibrary::testing::volumes_on_this_thread(None);
    assert!(e.contains("LOCALLIBRARY_VOLUMES is set"), "{e}");
    assert_eq!(scheduler_on_this_thread(None).unwrap().commands, Vec::<Vec<String>>::new());
    let settings = crate::plugins::host().unwrap().settings("rekordbox-backup", Some(&vault)).unwrap();
    assert_eq!(settings["schedules.backup"], false);
}
