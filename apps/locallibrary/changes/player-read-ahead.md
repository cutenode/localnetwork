### Fixed

- **The player no longer stutters on slow drives.** It read each track from the drive as it
  played, so one slow read (an iPod's hard disk, a cheap USB drive, a drive Spotlight was
  indexing) was heard as a dropout. Now each track is read ahead on a thread of its own, up to
  8 MiB past where it plays and 4 MiB behind for loops. Playing on takes what's in memory, and
  only a jump past that waits on the drive.
