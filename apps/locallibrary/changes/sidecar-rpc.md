### Added

- **A snapshot's library.** The sidecar's `snapshot.contents` reads the library a drive had when
  a snapshot was taken, a page of tracks at a time as `drive.contents` does, and a plugin with
  `vault:read` can call it, so it can bring back one playlist from a snapshot.
