### Added

- **A drive built from a library source can be analyzed as it's built.** `collection export DRIVE
  --from PLUGIN:SOURCE --folder F --analyze` has the analyzers chosen in `plugin roles` work out
  the beat grids, waveforms, keys and BPMs the source doesn't give, so a library with only tags
  (an iPod's, a folder of files) builds a drive that plays with grids and waveforms. What they
  work out is kept in the vault, so building again analyzes only new or changed files. They run
  once you confirm the build; a dry run only says how many files each would analyze.
