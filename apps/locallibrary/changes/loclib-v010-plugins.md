### Changed

- A plugin's manifest is `locallibrary-plugin.json`, plain JSON with a `$schema` for editors. A `locallibrary-plugin.toml` is refused, naming the file to write instead.
- Every capability, account and `net` limit in a manifest carries a `reason`, which `plugin info`, `plugin check` and the `--dev-plugin` warning show (`plugin list` shows the capabilities' ones).
- locallibrary's own plugin manifests are checked when it's built, and no longer as it runs. Commands that don't name a plugin's place on the command line read it without loading the plugins.
- The plugin protocol is at 0.3.0.
