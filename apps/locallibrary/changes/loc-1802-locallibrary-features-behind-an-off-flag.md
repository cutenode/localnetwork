### Changed

- **What a flag holds back stays out of help.** While `atmospherePublishing` is off for you,
  `--help` and Tab leave out `profile`, `settings` and `playlist` `publish` and `unpublish`,
  `sets publish`, and `settings import --from-handle` and `--from-account`; while
  `atmospherePersonalSpace` is off, `personal-space` and `sets share`. Running one anyway says in
  one line that it isn't available yet, dry run or not, before it plans anything. Taking down what
  you published still runs. `personal-space` no longer says "Not available to this account yet",
  and its `--json` drops `available`.
