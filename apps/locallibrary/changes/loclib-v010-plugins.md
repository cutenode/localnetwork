### Changed

- A plugin's manifest is `locallibrary-plugin.json`, plain JSON with a `$schema` for editors. A `locallibrary-plugin.toml` is refused, naming the file to write instead.
- Every capability, account and `net` limit in a manifest carries a `reason`, which `plugin list`, `plugin info`, `plugin check` and the `--dev-plugin` warning show.
- locallibrary's own plugin manifests are checked when it's built, and no longer as it runs. Commands that don't name a plugin's place on the command line read it without loading the plugins.
- A plugin locallibrary doesn't ship follows the same rules as one it does: it may have places of its own on the command line, use Local Network's token exchange (which signs in only the account types its server lists), write `computer.localnetwork.*` records through a plan you confirm, and ask for `library:delete-unbacked`.
- `collection export --grant` is `--folder`, and `plugins.source.plan`'s `grants` is `folders`.
- The plugin protocol is at 0.3.0. Its versioning rule is written down: additions raise the patch, breaking changes the minor before 1.0, and a host refuses a plugin built for a newer minor.
- `plugin check` warns of each key a manifest has that locallibrary doesn't know (`unknown_keys` with `--json`): it's left out, so a slip like `capability` for `capabilities` no longer passes unseen. A plugin with such a key runs, where it failed saying it describes itself otherwise than its manifest.
