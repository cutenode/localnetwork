### Added

- **Installing a plugin from its release.** `plugin install at://ACCOUNT/software.release.version/KEY`
  installs a plugin locallibrary doesn't ship from its release's link. It says nobody has reviewed
  the plugin, shows what it asks for with its reasons, and installs it once you agree, checking its
  program against the release's CID. `plugin list` marks it with where it came from, and `plugin
  remove ID` takes it away. Installed plugins are kept on this computer, outside the vault
  (`LOCALLIBRARY_INSTALLED_PLUGINS` names another folder).
