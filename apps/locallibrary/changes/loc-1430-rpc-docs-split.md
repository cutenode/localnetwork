### Changed

- `docs/rpc/` keeps the sidecar's contract as a file for each method and each type. `locallibrary
  rpc --emit-schema DIR` still writes the whole `schema.json` and `locallibrary.d.ts`, and
  `rpc.describe` now lists methods in order of name.
