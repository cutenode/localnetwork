### Changed

- **The sidecar is protocol 2: its `status` method is now `drives.status`.** The CLI's `status`
  prints what `fleet.status` answers, so `status` no longer names two different things.

### Added

- [sidecar.md](../docs/sidecar.md#commands-and-methods) has a table of each command and the
  methods it uses, and says which accounts `account.*` and `accounts.*` are.
