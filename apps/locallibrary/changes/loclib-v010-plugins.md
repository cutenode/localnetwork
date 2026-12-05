### Changed

- A plugin's manifest is `locallibrary-plugin.json`, plain JSON with a `$schema` for editors. A `locallibrary-plugin.toml` is refused, naming the file to write instead.
- Every capability, account and `net` limit in a manifest carries a `reason`, which `plugin list`, `plugin info`, `plugin check` and the `--dev-plugin` warning show.
- The plugin protocol is at 0.3.0.
