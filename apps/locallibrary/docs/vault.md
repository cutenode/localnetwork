# The vault

`pull` saves an export in the vault as a snapshot, from the drives that hold it: every file, kept
once however many snapshots and drives share it. Snapshots belong to an export; a drive pulls into
its own export unless `--export` names another.

```bash
locallibrary pull                                   # the drives of the export plugged in
locallibrary pull REKORDBOX --label "before NYE"    # name a snapshot you may want back
locallibrary export log                            # every export's snapshots, labels shown
locallibrary export push BACKUP --snapshot "before NYE"
locallibrary export ls                             # exports, their latest snapshot and drives
locallibrary export rename "My export" Home
locallibrary vault label 3f9a2c "Friday warmup"
locallibrary vault unlabel "Friday warmup"
```

A label works wherever a snapshot id does (`export push --snapshot`, `drive restore --from`,
`diff snapshot:...`) and is unique in the vault, ignoring case. `pull --export NAME` only pulls
into an export that exists: a name the vault doesn't know is asked about in a terminal and refused
otherwise (also with `--yes`), so a typo doesn't start a new export; `--new-export` starts one.

## Saving drives as they're plugged in

rekordbox deletes the history lists players recorded on a drive when it imports them, so a pulled
snapshot is the only copy that lasts. `watch` pulls drives for you as they're plugged in:

```bash
locallibrary watch                    # say which drives hold changes the vault lacks
locallibrary watch --pull             # and pull them
locallibrary watch --pull --sync-group  # then sync the export's other drives from it
locallibrary watch --pull --once      # look at what's plugged in now, then stop
```

It runs in the foreground (Ctrl-C stops it) and logs a line for each drive plugged in or
unplugged and for what it did (`--json`: one JSON object per line). A drive is looked at when it's
plugged in, when it's there as `watch` starts, and when its databases change (rekordbox
exporting to it), once they have gone unchanged for 5 seconds (`--settle SECS`). Drives ready
at the same time are saved as `prep` saves them: the newest export first, then drives back from a
set beside it. While another operation holds the vault or a drive (the TUI, the RPC sidecar, a
pull), it says so once and waits; `--once` gives up after a minute with an error.

- Only drives of an export the vault has are pulled: a drive that was never pulled, or whose
  export isn't in the vault, is left alone and never starts an export (pull it once yourself).
  Archive and retired drives are left alone too.
- A drive is pulled when it holds a newer state of its export than the newest snapshot (new history
  lists, an export). One that came back from a set after the main drive's newer export was pulled,
  with only player changes since (history lists, cues), is saved beside the newest snapshot, which
  stays the newest (`export push` still writes the newer export; `plays lists --all` lists its
  history lists, and `export log` shows it marked `beside`). One with other changes since is left
  alone: merge or sync it yourself.
- With `--sync-group`, after a drive is pulled (or found saved) as its export's newest, the
  export's other drives plugged in (`drive groups`) are synced from it when it's the newest of
  them with confidence, as `sync` with no drives does. When another drive is newer, or which is
  newer isn't certain, nothing is synced and the log says why. A drive saved beside the newest
  snapshot doesn't sync its group.

To have it run whenever you log in, starting now, install it (`setup` offers to):

```bash
locallibrary watch --install                   # watch --pull --sync-group at log in
locallibrary watch --install --no-sync-group   # only pull
locallibrary watch --uninstall                 # stop it
```

Each vault gets an agent of its own, named by a short hash of the vault's folder (`VAULT` below), so
installing one for a second vault leaves the first one's running. On macOS that's a launchd agent,
`~/Library/LaunchAgents/local.locallibrary.watch.VAULT.plist`, logging to
`~/Library/Logs/locallibrary-watch-VAULT.log`; on Linux a systemd user service,
`~/.config/systemd/user/locallibrary-watch-VAULT.service`
(`journalctl --user -u locallibrary-watch-VAULT` shows the log). `watch --install` says where the
log is. It runs the `locallibrary` you installed it with, with `--vault` and `--settle` when you
gave them, so install it again after moving the binary. On macOS it runs the copy drive writes run
from (see [drives](drives.md)), so its writes leave no `._*` files, and makes that copy again each
time it starts after an upgrade. Installing again replaces that vault's agent, options and all.
`watch --uninstall` stops the agent of the vault it's given (`--vault`, else the default one).
`status` reminds you of it when a drive holds changes the vault lacks.

macOS may ask to let `locallibrary` read removable volumes; if drives are never looked at, check
System Settings > Privacy & Security > Files & Folders. On Windows, a Task Scheduler task that runs
`locallibrary watch --pull --sync-group` at log on does the same.

Stopping it in the middle of a pull leaves no snapshot half made: a snapshot is recorded once all
its files are in the vault.

## Pruning old snapshots

Every pull adds a snapshot, so the vault only grows. `vault prune` removes the old ones and then
frees the files nothing else uses (as `vault gc` does; `gc` never removes a snapshot of an export,
saved beside its latest or not):

```bash
locallibrary vault prune --keep-last 10 --keep-daily 7 --keep-weekly 8 --dry-run
locallibrary vault prune --keep-last 20 --export Home
```

`--keep-last N` keeps each export's newest N snapshots; `--keep-daily N` and `--keep-weekly N`
keep the newest snapshot of each of the last N days or weeks that have one (in local time;
weeks start on Monday). Some
snapshots are always kept:

- each export's latest, and labelled ones (take a label off with `vault unlabel` to let it go);
- the state each drive was last seen holding (retired drives aside): `export push` relies on it to
  know a drive's changes are saved, `drive ls --known` counts how far behind a drive is from it, and
  a drive back from a set is told apart from a new export by it. When such a drive was registered
  at its unsaved set state, the snapshot it last shared with its partner isn't kept for it, and
  once pruned, `sync` refuses the two as diverged (safe: pull or merge it);
- the newest snapshot holding each history list, so `plays lists --all` and the DJ profile keep
  every set the vault has seen; a snapshot whose databases can't be read is kept too.

Which of two drives is newer comes from the lineage each drive keeps, so pruning doesn't change it.
The plan is shown first, and exactly that is removed (a pull or label in between makes it plan
again); history still runs through what was removed (`export log` skips it), and a removed
snapshot's id says when it was pruned.

## Browsing a snapshot

`vault browse` opens a past version of a drive as an ordinary folder, laid out as the drive was,
with nothing copied:

```bash
locallibrary vault browse "Friday warmup"                 # in a temporary folder, until Ctrl-C
locallibrary vault browse 3f9a2c --to ~/Desktop/friday    # in a new or empty folder of your choice
locallibrary vault browse 3f9a2c --keep                   # stays after the command ends
locallibrary vault views                                  # what's open, and any broken links
locallibrary vault unbrowse                               # remove them (or name one)
```

It prints where the folder is. The files in it are links into the vault, so they take no room:
hard links when the folder is on the vault's disk, symlinks otherwise. Hard links open and play like
any file. A symlink leads to a stored file named by its hash, so on macOS a double-click opens the
text editor: drag it into a player, or use Open With.

The view is read-only, since a stored file is named after what it holds. Writing to one fails with
"permission denied", and so does saving a new file there, so an edit can't vanish with the view.
Stored files are read-only from this version on; older ones become read-only when a view shows them.
An app that sets the permissions back can still get through, as can one that follows a symlink and
replaces the stored file itself: `vault verify` finds what changed.

A view goes when the command stops, on Ctrl-C or when its terminal closes. One a crash left stays
listed in `vault views` and warned of by `vault info` and `vault browse` until `vault unbrowse`
removes it. `vault unbrowse` only removes what the view made, so a file someone added to it stays and
is reported. Pruning a view's snapshot warns first and goes ahead. Hard links keep working, and the
space their files take isn't freed until the view is removed. Symlinks to files nothing else uses
break, and the rest keep working.

Views aren't available on Windows, where links take administrator rights.

## From another computer

```bash
locallibrary vault serve                  # on the computer that has the export: prints a code
locallibrary vault fetch <code>           # on the other one: copies what this vault lacks
locallibrary vault fetch <code> --export Home --dry-run
locallibrary export push REKORDBOX       # then onto a drive, as from any snapshot
```

`vault serve` lets other computers fetch the vault's snapshots until you press Ctrl-C. It prints a code to give the other computer; anyone with the code can read the
vault's exports while it's served, and a new code is made each time. It doesn't need the drives,
and it only reads the vault. `vault fetch` copies the snapshots it lacks and the files they list
that it lacks, each checked against its hash as it arrives, so a fetch that stops part way picks up
where it left off next time.

The computers connect directly when they can, on the same network or across the internet, and
through n0's public relays when they can't (the connection is encrypted end to end either way).
`--local` on both keeps it on the local network, with no relays.

An export this vault doesn't have is added under the other computer's name (with a number when
the name is taken here, as when both computers started an export of that name on their own). One it
has moves to the other computer's latest snapshot when that's newer. When the export changed on
both computers since they last matched, this vault keeps its own latest, and `vault fetch` names
the other's snapshot so you can `export push --snapshot` it. Labels come along unless the name is
taken here.

## Off-site copies

With `locallibrary vault copy-on-write on` (off until you turn it on), a pull makes a track
rekordbox's collection already holds on the vault's volume a copy-on-write copy of its file on
APFS, Btrfs and XFS, which takes no space until one side is written. The vault is then no second
physical copy of that track: a failing disk loses both, so a `vault copy` on another disk is what
backs it up. The first pull with it on also reads every file of the collection that's the size of
one on the drive. `du` and Finder count such a file at full size, and deleting it frees almost
nothing. The pull's summary says how many files came from the collection, and the setting goes out
with `settings export`.

```bash
locallibrary vault copy /Volumes/NAS/locallibrary        # the first copy takes a while; later ones copy what's new
locallibrary vault copy ~/Dropbox/locallibrary --verify  # also re-read what the copy has
locallibrary vault copy /Volumes/NAS/locallibrary --mirror   # and remove what the vault no longer has
locallibrary vault copies                                # where copies were made, when, and whether they're current
locallibrary --vault /Volumes/NAS/locallibrary export log   # a copy reads like the vault
```

A copy has the vault's layout, so `--vault DIR` (or `LOCALLIBRARY_VAULT`) works with it as it
does with the vault: after losing this computer, `export push` a snapshot from it onto a new drive.
Stored files are named by their content, so only ones the copy lacks are copied, each checked
against its name as it's copied. Snapshots are written once all their files are there, and the
list of each export's latest snapshot last, so a copy that's stopped (or loses its network
share) still holds the vault as it was at the last copy that finished; run `vault copy` again to
carry on. The copy's folder is made, but not the folders above it, so an unmounted share isn't
mistaken for an empty folder.

A copy keeps snapshots the vault has since pruned unless `--mirror`. It takes the vault's exports,
labels, sets, drive registry, settings profile, rule-based playlists, remembered player models and
profile preferences (and which snapshots were pruned), but not your Atmosphere sign-in. A snapshot
whose files are damaged in the vault is left out and reported, and `vault copy` exits with status 5
(`vault verify` says more). A copy that was written to since the last copy (pulled into, labelled or
given player models with `--vault`) isn't copied over unless `--force`.
