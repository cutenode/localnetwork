//! The commands that run the system's disk tools (`drive format`, `drive fsck`, `eject`, and
//! `sync --eject`) past their plans, with stand-ins for those tools as the only programs on
//! `PATH`: `diskutil` and `plutil` on macOS, `lsblk`, `udisksctl` and `fsck.vfat` on Linux. The
//! stand-ins describe each drive folder as the one volume of a USB disk of its own and change
//! nothing. `LOCALLIBRARY_VOLUMES` is unset, as the disk commands refuse to run under it, so the
//! drives are named by path.

#![cfg(any(target_os = "macos", target_os = "linux"))]

use std::path::{Path, PathBuf};

use serde_json::{Value, json};

use crate::support::{Env, Run, line, path, set_mode};

/// Each stand-in disk's size: 8 GB.
const SIZE: u64 = 8_000_000_000;

/// macOS: `plutil` passing on what it's given, with only the shell's own commands (nothing else
/// is on `PATH`).
const PLUTIL: &str = "#!/bin/sh\nwhile IFS= read -r l || [ -n \"$l\" ]; do printf '%s\\n' \"$l\"; done\n";

/// Linux: `udisksctl` unmounting, mounting and powering off, each done at once.
const UDISKSCTL: &str = "#!/bin/sh\necho \"udisksctl $1 done\"\n";

/// Linux: `fsck.vfat` finding errors.
const FSCK_VFAT: &str = "#!/bin/sh\necho 'There are differences between boot sector and its backup.'\nexit 1\n";

/// The stand-in disk the `i`th drive is on, as the system names it.
fn disk(i: usize) -> String {
    if cfg!(target_os = "macos") { format!("disk9{i}") } else { format!("/dev/llt{i}") }
}

/// A `case` branch of a stand-in: `printed` for the arguments `pattern` (a shell pattern) matches.
fn answer(pattern: &str, printed: &Value) -> String {
    format!("{pattern}) printf '%s\\n' '{printed}' ;;\n")
}

/// macOS: `diskutil` as JSON (with `plutil` passing it on), each drive the FAT32 volume of a disk
/// of its own. Ejecting succeeds, a check finds errors, and anything else (erasing) is refused.
fn diskutil(drives: &[&Path]) -> String {
    let mut script = String::from("#!/bin/sh\ncase \"$*\" in\n");
    for (i, root) in drives.iter().enumerate() {
        let (disk, root) = (disk(i), path(root));
        let part = format!("{disk}s1");
        let volume = json!({
            "DeviceIdentifier": part, "ParentWholeDisk": disk, "MountPoint": root, "VolumeName": "DJ",
            "FilesystemType": "msdos", "FilesystemName": "MS-DOS FAT32",
        });
        let whole = json!({
            "DeviceIdentifier": disk, "IORegistryEntryName": "Stand-in Disk Media", "Size": SIZE,
            "DeviceBlockSize": 512, "RemovableMediaOrExternalDevice": true, "Internal": false,
            "BusProtocol": "USB", "WritableMedia": true, "Content": "FDisk_partition_scheme",
        });
        let partitions = json!({ "AllDisksAndPartitions": [{
            "DeviceIdentifier": disk,
            "Partitions": [{
                "DeviceIdentifier": part, "Size": SIZE - (1 << 20), "VolumeName": "DJ", "MountPoint": root,
                "Content": "DOS_FAT_32",
            }],
        }]});
        script += &answer(&format!("'info -plist {root}'"), &volume);
        script += &answer(&format!("'info -plist {part}'"), &volume);
        script += &answer(&format!("'info -plist {disk}'"), &whole);
        script += &answer(&format!("'list -plist {disk}'"), &partitions);
    }
    script
        + "'eject '*) echo 'Disk ejected' ;;\n"
        + "'verifyVolume '*) echo 'File system check exit code is 8.'; exit 1 ;;\n"
        + "*) echo \"diskutil $*: refused by the stand-in\" >&2; exit 1 ;;\nesac\n"
}

/// Linux: `lsblk --json`, each drive the FAT32 partition of a disk of its own (one disk when one
/// is named, every disk otherwise).
fn lsblk(drives: &[&Path]) -> String {
    let disks: Vec<Value> = drives
        .iter()
        .enumerate()
        .map(|(i, root)| {
            json!({
                "name": format!("llt{i}"), "path": disk(i), "type": "disk", "size": SIZE, "rm": true,
                "hotplug": true, "ro": false, "tran": "usb", "vendor": "Stand-in", "model": "Disk",
                "serial": format!("SI{i}"), "pttype": "dos", "log-sec": 512,
                "children": [{
                    "name": format!("llt{i}p1"), "path": format!("{}p1", disk(i)), "type": "part",
                    "size": SIZE - (1 << 20), "fstype": "vfat", "fsver": "FAT32", "label": "DJ",
                    "uuid": format!("0000-000{i}"), "mountpoint": path(root),
                }],
            })
        })
        .collect();
    let mut script = String::from("#!/bin/sh\ncase \"$*\" in\n");
    for (i, d) in disks.iter().enumerate() {
        script += &answer(&format!("*' {}'", disk(i)), &json!({ "blockdevices": [d] }));
    }
    script + &answer("*", &json!({ "blockdevices": disks })) + "esac\n"
}

/// A folder of stand-ins for the disk tools (see the module docs) describing `drives`, the `i`th
/// on the disk [`disk`] `i`, and a home folder for the commands.
fn disk_tools(env: &Env, drives: &[&Path]) -> PathBuf {
    let bin = env.outside("bin");
    std::fs::create_dir(&bin).unwrap();
    std::fs::create_dir(env.outside("home")).unwrap();
    let scripts = [
        ("diskutil", diskutil(drives)),
        ("plutil", PLUTIL.to_string()),
        ("lsblk", lsblk(drives)),
        ("udisksctl", UDISKSCTL.to_string()),
        ("fsck.vfat", FSCK_VFAT.to_string()),
    ];
    for (tool, script) in scripts {
        std::fs::write(bin.join(tool), script).unwrap();
        set_mode(&bin.join(tool), 0o755);
    }
    bin
}

/// `args` run with the stand-ins in `bin` as the only programs and the machine's drives not
/// hidden.
fn run(env: &Env, bin: &Path, args: &[&str]) -> Run {
    let out = env
        .command()
        .env_remove("LOCALLIBRARY_VOLUMES")
        .env("PATH", bin)
        .env("HOME", env.outside("home"))
        .args(args)
        .output()
        .unwrap();
    Run {
        out: String::from_utf8(out.stdout).unwrap(),
        err: String::from_utf8(out.stderr).unwrap(),
        code: out.status.code().unwrap(),
    }
}

/// Formatting plans the erase of the drive's disk and, once the erase is confirmed, goes on to
/// erase it: here the stand-in refuses (macOS), or the disk's device can't be opened (Linux), so
/// it fails naming the disk, with the drive as it was.
#[test]
fn a_confirmed_format_goes_on_to_erase_the_disk() {
    let env = Env::new();
    let main = env.drive("Main");
    let bin = disk_tools(&env, &[&main]);

    let r = run(&env, &bin, &["drive", "format", path(&main), "--dry-run"]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.starts_with(&format!("Format Stand-in Disk ({}, ", disk(0))), "{}", r.out);
    assert!(r.out.contains("rekordbox library, 2 tracks (vault not checked)"), "{}", r.out);
    assert!(r.out.contains("\"DJ\""), "the volume's label is kept: {}", r.out);

    let before = Env::files_in(&main);
    let r = run(&env, &bin, &["drive", "format", path(&main), "--erase", &disk(0)]);
    assert_eq!(r.code, 1, "{}\n{}", r.out, r.err);
    assert!(!r.err.contains("not confirmed") && r.err.contains(&disk(0)), "{}", r.err);
    assert_eq!(Env::files_in(&main), before);
}

/// A check of a drive's file system that finds errors says how to repair them safely: pull the
/// drive into the vault first.
#[test]
fn a_file_system_check_with_errors_says_to_pull_before_repairing() {
    let env = Env::new();
    let main = env.drive("Main");
    let bin = disk_tools(&env, &[&main]);
    let r = run(&env, &bin, &["drive", "fsck", path(&main)]);
    assert_eq!(r.code, 4, "{}\n{}", r.out, r.err);
    assert!(line(&r.out, "Main: ").contains("file system errors found"), "{}", r.out);
    assert!(
        r.out.contains("Pull the drive into the vault first, then run `locallibrary drive fsck --repair`."),
        "{}",
        r.out
    );
}

/// Ejecting a drive on a disk of its own unmounts it and powers the disk off.
#[test]
fn a_drive_is_ejected() {
    let env = Env::new();
    let main = env.drive("Main");
    let bin = disk_tools(&env, &[&main]);
    let r = run(&env, &bin, &["eject", path(&main)]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("✓ Main ejected; it can be pulled out"), "{}", r.out);
}

/// `sync --eject` ejects both drives once the sync is done.
#[test]
fn a_sync_ejects_its_drives_after() {
    let env = Env::new();
    let (a, b) = (env.demo("A"), env.blank("B"));
    let bin = disk_tools(&env, &[&a, &b]);
    let r = run(&env, &bin, &["--yes", "sync", "--from", path(&a), path(&b), "--eject"]);
    assert_eq!(r.code, 0, "{}\n{}", r.out, r.err);
    assert!(r.out.contains("✓ copied 10 files ("), "{}", r.out);
    assert!(r.out.contains("✓ A ejected\n") && r.out.contains("✓ B ejected\n"), "{}", r.out);
}
