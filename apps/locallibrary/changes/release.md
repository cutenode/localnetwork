### Changed

- **Installers put locallibrary in `~/.local/bin`.** The shell and PowerShell installers install
  into `$XDG_BIN_HOME`, or `~/.local/bin` when that isn't set, in place of `~/.cargo/bin`, and
  `bug` reports a binary there as the installer script's.
- **Signed binaries.** The macOS binaries are signed and notarized, and the Windows binary and
  PowerShell installer are signed with Azure Artifact Signing.
