### Changed

- **What a flag holds back stays out of help.** While `atmospherePublishing` is off for you,
  `--help` and Tab leave out `profile`, `settings` and `playlist` `publish` and `unpublish`, and
  `settings import --from-handle` and `--from-account`; while `atmospherePersonalSpace` is off,
  `personal-space` and `sets share`. Running one anyway says in one line that it isn't available
  yet, in the same words the library uses, dry run or not, before it plans anything. Taking down
  what you published still runs, and so does `sets publish --to`, which stays listed; `sets
  publish` without `--to` is refused. `personal-space` no longer says "Not available to this
  account yet", and its `--json` drops `available`.
