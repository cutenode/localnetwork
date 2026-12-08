### Fixed

- A drive's `exportLibrary.db`, or a `master.db`, whose schema names a column with bytes that
  aren't UTF-8 is refused, where reading it crashed locallibrary.
