### Added

- **A pack and check-only drives in `prep.plan`.** The sidecar's `prep.plan` takes `check_only`,
  drives it checks and ejects but never saves or syncs, and `pack`, a set packed onto a drive
  after the sync, from the drive the sync copies from. The pack's plan is in the one confirm, and
  `initialize` lists `prep.pack` so a client can tell.

### Changed

- **Ejecting after a set's check tries every drive.** One drive that can't be ejected no longer
  keeps the others mounted. When `prep` can't tell which drive holds the newest export, it keeps
  the drives mounted and packs nothing.
