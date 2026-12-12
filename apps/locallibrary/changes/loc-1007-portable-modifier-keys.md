### Added

- Keys can take `mod-` and a letter, which is cmd on macOS and ctrl elsewhere, and `alt-` and a
  letter (option on macOS). A key set with `mod-` follows you between a Mac and Linux. cmd comes
  through in terminals with the kitty keyboard protocol, which the player turns on while it runs
  and turns off when it quits or crashes; elsewhere `mod-` is ctrl, and the Keys screen and the help
  say so.
- The terminal apps' own cmd shortcuts (cmd-c, v, q, w, t, n, h, m and comma) are refused as keys,
  with why.

### Changed

- Where option types characters, a key pressed on the Keys screen is kept as the character it typed.
