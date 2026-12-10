### Changed

- The sidecar refuses a parameter a method doesn't take, as `invalid_params` with `fields.path`
  naming it, instead of dropping it while the rest runs. A method without parameters takes `{}`
  or none. Every method that writes still takes `overwrite_archive`, and the contract lists it
  with each one's own parameters.

### Fixed

- `plugin check` warns of each key in a manifest that locallibrary doesn't know, such as a
  misspelt `[[contributes.comands]]`, and lists them under `unknown` with `--json`. A plugin
  whose manifest has one runs again: it was failed for describing itself otherwise.
