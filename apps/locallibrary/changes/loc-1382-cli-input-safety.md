### Changed

- `sets new` and `sets edit` take a partner with an Atmosphere account as `--with 'Name=did:...'`, so a DID is never published as their name. A DID on its own, or one that isn't well formed, is refused (exit 2), and a name that looks like a handle gets a warning that they won't be asked to confirm the credit.
- A bare word names a drive or a library, never a folder of that name in the working directory: give a folder by its path (`./home`).

### Fixed

- Playlist and drive names from a drive print without control characters, so a name can't clear the screen or set the terminal's title. A new playlist or drive name with a control character is refused, as is a drive name over 64 characters or one another drive already has.
- Search finds titles with accents when typed without them (`stavostranos` finds "Stavöstranos"), and a playlist name typed with a separate accent, as macOS often hands it over, finds the playlist instead of making a second one.
- A contact with a line break says so instead of asking for a contact, and a name too long for export.pdb says how much of it fits.
