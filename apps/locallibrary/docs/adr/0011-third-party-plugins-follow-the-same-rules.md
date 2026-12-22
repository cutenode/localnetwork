# A third-party plugin follows the same rules as a built-in one

A third-party plugin is one locallibrary doesn't ship. It runs as you: you name it on each run
(`--dev-plugin`, or `LOCALLIBRARY_DEV_PLUGINS`), or install it from its release's link, unreviewed
(ADR 0008). Every run warns that one you named is loaded, installing warns it's unreviewed, and names its capabilities with the reason its manifest gives for each,
and `locallibrary plugin check` vets it before you run it. Once it runs, it's held to exactly the
same rules as a built-in plugin, but one (the token exchange, below): the same capabilities, the same access to accounts and the same
checks of its manifest. Where it came from changes what you're told about it, never what it may
ask for, so an author can build anything a built-in plugin does, and the built-in plugins live
under the rules everyone else does.

This removes three of the four things only built-in plugins could do, and keeps the fourth for now:

- **Deleting without an undo copy.** Only built-in plugins could ask to delete tracks without
  keeping their files. Any plugin can now ask for it (`library:delete-without-undo-copy`), agreed
  to on its own apart from the plugin's other capabilities. `collection:sign-in` (ADR 0006) is
  agreed to the same way. Until you agree, only the calls that need one fail.
- **Commands on the command line.** A third-party plugin couldn't give its commands or operations a
  place (`cli`, as in `locallibrary playlist import`). Any plugin may, unless the name is taken by
  locallibrary's own commands or another plugin's, a plugin its flags leave out for now included,
  so a flag turning on never changes what a command line runs.
- **Local Network's token exchange (kept).** Only built-in account plugins may use it, since it
  signs people in as Local Network (ADR 0001). Its server checks the account type but not the plugin
  or the scopes it asks for, so any plugin naming it could ask a service for any scope under Local
  Network's name. The host refuses a third-party manifest naming it until plugins install from a
  reviewed registry (ADR 0008), which can vouch for the plugin.
- **Local Network's records.** Only built-in plugins could write `computer.localnetwork.*` records.
  Any plugin may, through the same Plan you confirm for any Atmosphere write, as atproto expects of
  any app writing any Lexicon.

A manifest locallibrary ships is checked by the same `Manifest::validate`, when locallibrary is
built rather than as it runs (ADR 0010). The one check left only for those is that they have no
key locallibrary doesn't know: a newer plugin's is left out, a shipped plugin's is a mistake.

Any plugin may name a feature flag (`flag`, `kill_switch`) from the repository's flag catalog, and
one locallibrary doesn't know is refused. A flag paces a rollout; it keeps nobody out, since
anyone can change what's on their own computer.

Its schedules are the one exception. The computer's scheduler runs locallibrary without you, so
a scheduled run has only the plugins locallibrary ships, and turning on a third-party plugin's
schedule is refused.

## Considered options

- Keep the built-in exceptions: a third-party plugin could never do what Discogs or
  rekordbox-backup does, and no built-in plugin would show whether the rules are enough.
- A list of trusted publishers who skip them: a list to keep, and two sets of rules again.
- Install third-party plugins: something you named once would keep running on its own, before
  there's a way to vet or update it (ADR 0008's registry is that way).
- Decline a capability agreed to on its own and lose the whole plugin: refusing the sign-in tokens
  in a collection backup shouldn't cost the collection backup.
