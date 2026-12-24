# A library source may build a drive around audio already on it

A library source build (`collection export DRIVE --from PLUGIN:SOURCE --folder FOLDER`) copies
each track's audio from the folders chosen into the drive's `Contents/`. It refuses a chosen folder
on the drive being written, and leaves out a file outside the chosen folders. That makes the drive
a copy of a library kept somewhere else. But some libraries already live on a drive:
an iPod in disk mode keeps its songs in `iPod_Control/Music/F00` to `F49`, and a 30 GB iPod
holding 22 GB of them has no room for a second copy. A build may now leave such audio where it is
and write a rekordbox library around it: `PIONEER/` naming `/iPod_Control/Music/F23/ABCD.mp3`
rather than a copy under `/Contents/`. This is audio in place, for any drive, not only iPods.

rekordbox already does this. A track whose file is on the USB drive it exports to keeps its file
where it is, and players play it from there. locallibrary already reads such libraries: audio a
library names outside `PIONEER/` and `Contents/` is part of the library (`Device::extra_keys`),
scanned, checked and pulled with the rest, copied when it's missing and never deleted. Deleting a
track leaves its file in place. A source build gets the same footing, under these rules:

- **Only what's outside locallibrary's folders.** A chosen folder may now be on the drive being
  written (`--folder /Volumes/IPOD`). A source track whose file is in a chosen folder there,
  outside `PIONEER/`, `Contents/` and `.locallibrary/` (in any letter case), is kept in place. One
  under them is still left out, since locallibrary manages what's there and may replace or remove
  it. A file in a chosen folder elsewhere (another drive, or this computer) is copied, and one
  outside every chosen folder is left out, as now.
- **Read, never written.** Audio in place is never written, moved, renamed or deleted by a build,
  by a later build, or by any edit: it belongs to whatever put it there (iTunes, for an iPod). It
  stays inside the rule that nothing outside `PIONEER/`, `Contents/` and locallibrary's own
  `.locallibrary/` is written ([How it works](../how-it-works.md#safety)). Tags, cues and grids an edit changes go in the
  databases and analysis files, never in the audio. Deleting the track removes it from the
  library and leaves the file.
- **Checked as it's planned, and again before it's written.** The plan hashes each file it keeps
  in place, and the build checks every one against its size and hash before the databases are
  swapped in. If one changed or went since the plan (an iTunes sync, say), the build is refused as
  a stale plan and nothing is written. Building again plans from what's there now.
- **`sync` refuses such a drive, for now.** A drive whose library a source built in place isn't a
  source or a target of `sync`, `export push` or `pack`, and a change to it isn't copied onto its
  export's other clones, until copying it has a design of its own: its audio belongs to another
  program, and copying it to another drive copies that program's folders too.

The iPod stays an iPod. Apple's firmware reads only `iPod_Control/`, and the build writes nothing
there. Players read the rekordbox library in `PIONEER/` and the audio it names, never the iPod's
own database. So the build adds a library beside the iPod's own and changes nothing the iPod
reads. When iTunes syncs it again and replaces songs, `check` and `doctor` report the tracks
whose files went, and building again from the source brings the library back in line.

Before the first release that builds in place, a build onto an iPod is played on a CDJ: every
track loads, and its waveform and beat grid show.

## Considered options

- Copy always, as now: an iPod has no room for its music twice, and a drive's audio already
  where players can reach it is copied for nothing.
- Move the audio into `Contents/`: the iPod's firmware and iTunes lose every song.
- Links from `Contents/` to the audio: FAT32 has neither hard nor symbolic links, and players
  don't follow them.
- Let a plugin write `PIONEER/` itself: drives are written only by the host, through its checks
  and its undo copies. A plugin's calls only read, naming a drive by name or id, never a path
  ([Plugins](../plugins.md#safety)). A plugin with `exec:` capabilities runs other programs as
  you, and they could write a drive anyway, so leaving drive writes to the host is a design rule
  the host can't enforce.
- Sync it as rekordbox's in-place tracks are synced, copying the audio when the target lacks it:
  simpler, and what a drive rekordbox exported gets now, but it writes another program's folders
  onto a drive that isn't that program's. Left for when there's a design for it.
