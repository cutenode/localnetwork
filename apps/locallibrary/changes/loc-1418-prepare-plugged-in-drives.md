### Changed

- **Prepare's drives step picks tonight's drives.** It lists every drive plugged in, each in its
  lane: the open drive's library's clones are synced, a drive with the set role is the set drive,
  and an archive, a retired or packed drive, another library's and one the vault doesn't know are
  only checked, each saying why. The open drive and its clones are marked to begin with. Check and
  eject take every drive marked, saved or not, and a check's report gives each one that isn't a
  clone its lane.
- **Sync takes the clones marked.** It copies the newest of them onto the rest, and its confirm
  names each drive it writes and the one it copies from. An archive or a packed drive is never
  among them.
- A Windows drive reads `SD (E:)`, as Explorer names it, not `E:\`.

### Fixed

- Checking a library's drives in Prepare checked only the open one until the drives' status was
  read, and left out a drive the vault didn't file under the library without saying. It waits for
  the status now, and an unplugged drive is said in the report.
- Sync asked to "try again in a moment" until the drives' status was read. It waits for it now,
  then plans and asks. Planned after you've left the view, it waits on the Sync row as "plan ready".
- A sync that can't tell which drive is newest says "failed" on the Sync row.
