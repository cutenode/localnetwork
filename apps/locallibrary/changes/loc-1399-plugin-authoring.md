### Changed

- **`plugin check` is `plugin try`**, so it's no longer one letter from `plugin checks`. `check`
  still works. It lists every rule a manifest breaks in one run, and a manifest parse error (its
  syntax, or a capability there isn't) is a problem with exit status 4, as the rest are.
- **`plugin try` takes the program as `--dev-plugin` does** (`plugin try MANIFEST PROGRAM`), or
  after `--` with its arguments. An account plugin needs no program, there or in `--dev-plugin`.

### Fixed

- A plugin's program given by a relative path (`--dev-plugin MANIFEST:target/debug/my-plugin`,
  the docs' own example) starts: it's found from the folder you ran locallibrary in, not the
  plugin's work folder. When a program can't start, the error names it.
- The SDK's echo example passes `plugin try`: its export format is `echo-m3u`, since `m3u` is
  `export --format`'s.
- Plugin errors say what went wrong: where a program's `describe` answer differs from its
  manifest, that a program sending `hello` back doesn't speak the protocol, how a plugin that
  stopped exited, and never "not found: not found". A failing check's log line names the plugin once,
  and the `cli` rule says how a plugin's commands run instead.
