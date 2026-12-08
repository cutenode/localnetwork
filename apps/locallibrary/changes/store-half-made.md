### Fixed

- A vault whose making was cut off (a crash after its folders and before `vault.json`) is made
  the next time it's opened, where every later command refused its folder as not a vault. A
  `vault copy` cut off at the same point carries on the next time too.
