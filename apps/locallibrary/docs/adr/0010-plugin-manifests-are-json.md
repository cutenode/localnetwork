# Plugin manifests are JSON

A plugin's manifest is `locallibrary-plugin.json`, plain JSON with no comments, read with
serde_json. It replaces `locallibrary-plugin.toml`, and this replaces ADR 0008's "the TOML stays
the authority": the JSON manifest is the authority, and the registry's permissions must agree with
it.

Everything else locallibrary writes was already JSON. The TOML was converted to JSON when
locallibrary was built, because reading TOML took ten times as long on every start. Manifests
embed JSON Schemas and Lexicons, which read as TOML tables only awkwardly, and the manifest schema
allows `null` in places TOML can't write it. ADR 0008 puts the manifest in an atproto record,
which is JSON too. No third-party plugin existed yet, so a `.toml` manifest is refused with a
message naming the file to write instead, with nothing read for compatibility.

What the comments said about why a plugin needs something is now data. Every capability, every
account a plugin asks for and every `net` limit carries a `reason`, which `plugin info`, `plugin
check` and the warning for a plugin given with `--dev-plugin` show. `plugin list` is a summary, so
it shows the capabilities' reasons only. `$schema` points
at `crates/loclib-plugin/manifest.schema.json` for editors. Anything only maintainers need goes in
the plugin's README.

locallibrary's own manifests are checked when it's built: its build script runs
`Manifest::validate` over each one, refuses keys it doesn't know and flags missing from
`flags/catalog/`, and fails the build saying which. Nothing checks them again as locallibrary
runs, which kept a millisecond of JSON Schema compiling out of every command.
This replaces the 2026-12-01 decision to check them again when a release first loads plugins and
leave a bad one out (decided 2026-12-04): compiled-in manifests can't change after the build, so
that check could never fail.

## Considered options

- JSONC, for comments: one more parser, and editors and the registry's record would each need to
  agree on the dialect. The reasons people need are data now, and the rest fits in a README.
- Keep TOML and its build-time conversion: the format a manifest is written in and the one it's
  read and published in would stay different.
- Check built-in manifests on every start of a release build: the same check, paid on every run
  instead of once per build.
