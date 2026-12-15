### Changed

- A mix's data is written with `mix export RECORDING... -o PATH` (with `--format`, `--option`
  and `--replace`, and `--dry-run` for a plugin's format); `mix` keeps `--html` and `--open`.
  `profile document` is `profile export`.

### Removed

- `mix --export` and `profile document` (and its alias `doc`), with no aliases.
