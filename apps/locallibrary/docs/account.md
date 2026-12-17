# Atmosphere account

Signing in and publishing are alpha: so far they've only been tested against a mock server, so
expect rough edges and changes.

```bash
locallibrary account login dj.example.com    # sign in in the browser
locallibrary account                         # who's signed in, and until when (then the accounts plugins use)
locallibrary account status --check          # ask the account's server (refreshes the session)
locallibrary account logout                  # revoke the session and remove it from this computer
locallibrary account flags                   # which feature flags are on for you
```

Your Atmosphere account is the one you use for Bluesky and other AT Protocol apps, hosted by
Bluesky or any other server. Signing in happens in your browser, on your account's server:
locallibrary never sees your password. Give your handle, a DID, or your server
(`locallibrary account login https://bsky.social`, which also lets you pick an account or make
one). Signing in asks to know who you are, and for tokens for two of Local Network's website's
methods: one says which [feature flags](#feature-flags) are on for you, the other has its directory
read your records again ([below](#where-records-are-read)). Signing in from the player also asks
to publish the keys you set in it ([Your own keys](player.md#your-own-keys)), and to take them down,
`repo:computer.localnetwork.locallibrary.keybinds`; otherwise
locallibrary can't post or change anything. [Publishing](#publishing) asks for more the first
time, by signing in again: permission to create, replace and delete the eight record types it
publishes (`sets delete` takes a set and its recording off the account), to upload audio
files (a set's recording), and to ask Local Network's directory to read them again, and nothing
else in the account. `account login
--publish` asks for it up front. [Reporting a bug](#reporting-a-bug) asks
the same way, the first time, for permission to post bug reports and nothing else. A plugin that
writes records needs permission for each type it writes, which `account login --scope
'repo:NSID?action=create&action=update'` asks for, and the plugin's error says which (see
[Plugins](plugins.md#atmosphere-records)).

- **Those two tokens are one scope**, `rpc?aud=*&lxm=computer.localnetwork.directory.requestIndex&lxm=computer.localnetwork.flags.getFlags`.
  A session from before it still works, without it: see [Feature flags](#feature-flags).
- **Publishing's permission is a permission set**, the Lexicon
  [`computer.localnetwork.locallibraryPublishing`](../../../lexicons/computer/localnetwork/locallibraryPublishing.json):
  sign-in asks for `include:computer.localnetwork.locallibraryPublishing`, the server shows the
  set's title and description when you approve, and the session is given what the set lists in
  its place (`repo:computer.localnetwork.locallibrary.settings`,
  `repo:computer.localnetwork.locallibrary.keybinds`, `repo:computer.localnetwork.locallibrary.lock`,
  `repo:computer.localnetwork.dj.profile`, `repo:computer.localnetwork.dj.set`, `repo:computer.localnetwork.dj.recording`,
  `repo:computer.localnetwork.dj.picks` and `repo:computer.localnetwork.dj.playlist` for creating,
  replacing and deleting them, and
  `rpc:computer.localnetwork.directory.requestIndex?aud=*`, a token for that one method of Local
  Network's website; see [Where records are read](#where-records-are-read)). A permission set
  can't allow uploads, so the same sign-in asks for `blob:audio/*` beside it: audio files, and no
  other kind. Servers
  look the set up when you sign in and every time the session is refreshed, so it has to be
  published first (`pnpm -C apps/web lexicons:publish`, with the `_lexicon.localnetwork.computer`
  DNS record it checks); until it is, a sign-in that allows publishing fails. locallibrary asks
  DNS for that record first, and while it isn't there, `account login --publish` and the publish
  commands say publishing isn't open yet instead of opening the browser (`--dry-run` still shows
  what would be published). When DNS can't be asked, signing in goes ahead, and a server's
  `invalid_scope` refusal for the set is explained the same way. `LOCALLIBRARY_PERMISSION_SET=published`
  (or `unpublished`) answers in place of DNS. It's named directly
  under `computer.localnetwork` because a set can only allow records under its own name's parent.
- **The browser comes back to locallibrary** on a one-off `127.0.0.1` port, and only the address
  that carries this sign-in's `state` counts. When the browser runs on another computer (over
  SSH), `--paste` takes the address it ends up on instead; `--no-browser` only prints the link.
  Only `https://` sign-in pages are opened.
- **The session is kept in the system keychain** (macOS Keychain, Windows Credential Manager, the
  Secret Service on Linux), one item per store folder and account: the key every token is tied to
  and the refresh token. The rest is in `atmosphere.json` in the store folder. Without a keychain,
  `--session-file` (or `LOCALLIBRARY_SESSION_STORE=file`, which the player and the sidecar go by)
  keeps it all in files only you can read. Signing out revokes both tokens at the server and removes
  them here; if the keychain doesn't answer, it says what's left and the next `account logout` tries
  again.
- **Servers found from a handle or DID are only reached at public `https://` addresses**, never
  an address on this computer or its local network, and redirects too (a name that leads there
  fails the certificate check before any request is sent); certificates are checked against the
  system's trusted roots as well as the bundled ones.
- **Sessions last up to two weeks** on Bluesky's servers, however often they're refreshed; then
  sign in again. `account` shows the date. One account is signed in at a time.
- **Servers know locallibrary as `locallibrary.localnetwork.computer`**: they fetch its client
  document from `https://locallibrary.localnetwork.computer/oauth-client-metadata.json`, show that
  name when you approve, and remember the approval. The Local Network web app
  ([`apps/web`](../../web)) serves that host: the document (in its `src/lib/tools/locallibrary/`;
  `locallibrary account client-metadata -o …` regenerates it), and a redirect from the host's
  front page to locallibrary's page on localnetwork.computer. Until it's online, sign-in says so
  and falls back to the `http://localhost` development client, which servers show as "a local app"
  and ask about every time (`account` says when a session is the development client's). The
  document lists every scope a sign-in may ask for, publishing's (`blob:audio/*` too) and bug
  reports' (`repo:app.userinput.discussion?action=create`) included, and servers refuse a sign-in that asks for more: a version that asks for new scopes needs the hosted document updated
  first. Until it allows them, sign-in stops and says so. `--dev-client` chooses that client on
  purpose; `--client-id` (or `LOCALLIBRARY_OAUTH_CLIENT_ID`) another document.

The OAuth itself (finding your server, the authorization request, PKCE, DPoP-bound tokens, the
checks on the server's answer, refresh and revocation) is the
[jacquard-oauth](https://crates.io/crates/jacquard-oauth) client's.

## Publishing

```bash
locallibrary settings publish                 # your My Settings
locallibrary profile publish --dry-run        # your DJ profile: look first
locallibrary sets publish last --hide 3,7     # your latest set, without naming tracks 3 and 7
locallibrary sets publish last --to atmosphere:recording   # and its recording, in your account
locallibrary sets publish last --no-lookup    # without looking up MusicBrainz IDs first
```

Publishing writes a record to your account's repository, where anyone can read it and other
apps can show it. Each command shows exactly what it will publish (`--dry-run` stops there,
and works signed out; `--json` prints the record) and asks first, then publishes exactly that,
to the account it named: it replaces only the version the plan showed, so if the record was
published from somewhere else in between, or another account signed in, nothing is replaced. Like
every write, it exits with status 3 when
it wasn't confirmed (see `locallibrary --help`). The first time, it asks you to sign in again to
allow publishing (`--paste`, `--no-browser` and `--timeout` work as for `account login`), then
shows the plan again for the account you approved. Publishing again replaces the record.

Publishing, importing published settings and keys, teal.fm plays, the records a plugin writes and
the plans of its set destinations wait on the `atmospherePublishing` [feature flag](#feature-flags):
while it's off for you, they say publishing isn't available yet. Taking down what you published
never waits on it. Uploading a recording also needs `atmosphereRecordingUploads`.

| Command | Record | Holds |
| --- | --- | --- |
| `settings publish` | `computer.localnetwork.locallibrary.settings`, key `self` | the settings profile's base values |
| the player, signed in, after a key changes | `computer.localnetwork.locallibrary.keybinds`, key `self` | the keys you set in the player that differ from its own, by action id, and who you imported them from |
| `profile publish` | `computer.localnetwork.dj.profile`, key `self` | the [profile document](sets.md#dj-profile), in whole numbers: counts rounded down, shares as percents |
| `sets publish <set> --to atmosphere:recording` | `computer.localnetwork.dj.recording`, keyed by the set's id (the atmosphere plugin writes it, once you confirm it), then the set's record | the recording on this computer, uploaded to your account (as AAC when it has to be, see [Sets](sets.md#sets)), and how long it plays |
| `sets publish <set>` | `computer.localnetwork.dj.set`, keyed by the set's id | the day, title and kind (club, festival, radio, livestream, studio, or your own word), the venue with its city and country, the event it was part of, who you played with (`playedWith`), where to listen (`links`, each with its name) and the record its recording plays from (`recording`, such as a plyr.fm track), what the tracklist came from (`sources`: `history`, `mix`, `added`), and the tracks in order: artist, title, the artists one by one, the key the track is known by everywhere, release, ISRC, MusicBrainz IDs, BPM, Camelot key, start time, and how each came in |
| `playlist publish <drive> <playlist>` | `computer.localnetwork.dj.playlist`, keyed by a random key kept for the playlist's path in `shared-playlists.json` | its name (not the folders above it) and its tracks in order, shaped as a set's, up to 500 |
| `playlist publish <drive> <playlist> --picks` | `computer.localnetwork.dj.picks`, key `self` | your Picks: the playlist's tracks in order, up to 50, replacing the ones published |

`playlist unpublish <drive> <playlist>` takes a shared playlist down again, and `playlist unpublish
--picks` your Picks. A playlist's record key is kept on the computer that shared it, for its path,
so one renamed or deleted since, or shared from another computer, goes by the at:// URI it was
published at (`playlist unpublish at://...`), which `playlist publish`
printed, when it's on the account you're signed in to. Each shows what Local Network's directory
has there and asks first; `--dry-run` stops there. Your own data server deletes it, whether or not
the directory has it yet. `profile unpublish` and `settings unpublish` take down your profile and
My Settings the same way.

[ADR 0009](adr/0009-only-counts-and-chosen-lists-are-published.md) lists every record locallibrary
publishes and what it may hold.

A set keeps up to 10 links. Publishing it at a destination (`sets publish <set> --to`) replaces the
link that destination gave before and keeps the others; an 11th is refused before anything is
sent. `sets edit <set> --link URL` (repeatable) replaces the whole list. Signed in, `sets publish`
also suggests the event a set was played at, from the shows on Local Network starting that day or
the day before that you announced, or another manager of your project announced for it, past ones
included. `sets edit <set> --event <at-uri>` links it.

A set's notes, its recording (unless you upload it), the histories it came from and the files'
paths stay on this computer. Tracks you marked unnamed (`sets edit <set> --unnamed 3`), tracks your profile hides
(`profile hide`) and the positions you give with `--hide 3,7` are published as unidentified:
only their place in the set and when it starts. The venue, city and country also go out as a
`community.lexicon.location.address`, which needs a country: without one, the city stays out.
`sets delete` deletes a published set's record and its recording's from the account first, whether
or not Local Network's directory has read them yet, and names those it has before it asks; signed
out, they stay. A session signed in before publishing could delete them, or one that has ended, is
told to sign in again (`account login --publish`), and the set stays until then.

A track's title goes out as `trackName`, its mix name (`Extended Mix`) as `trackDiscriminant` and
its length in seconds as `duration`, named as in teal.fm's plays, and its artists one by one when
its credit names several (split at commas, semicolons and "feat."; a collaboration such as `A & B`
is split into its acts when the set has an ID for each, as Picard tags them, and otherwise the
directory tells). `trackKey` is the key the track is known
by in every set and in teal.fm plays, so a reader can group them: its recording's MusicBrainz ID,
else its ISRC, else its artists, title and mix name, normalized. Its MusicBrainz IDs go out (as
`mbid:<uuid>`, the way teal.fm writes them) when the set has them. rekordbox keeps no MusicBrainz
IDs, so they're read from the files on the mounted drives when a set is made or
edited (as MusicBrainz Picard tags files), or from the store's copy of a file no mounted drive
holds (its tags only), else from what a plugin's analyzer worked out for the
`recording`, `release` and `artists` [roles](plugins.md#roles): the musicbrainz plugin's unless
you choose another, which looks a track up on MusicBrainz by its ISRC. Before publishing, `sets
publish` runs that analyzer on the tracks it will name that have no IDs yet, and keeps what it
finds in the set, so later publishes don't ask again. Tracks whose drive isn't plugged in are
skipped, and it says how many. An analyzer failing is a warning, and the set publishes without
those IDs. `--no-lookup` skips the lookup, `plugin roles recording --none` turns it off for
good, and `--dry-run` never runs it, nor does a publish that can't happen: signed out, or not
confirmed (no `--yes`, and no terminal to ask in). What it did is among the plan's notes. An artist's ID goes
with their name only when the set has one for each artist the credit names, or for each act. For a set built from
a recording, each track says how it came in (`transitionIn`), as the recording's [mix
report](sets.md#mixes) heard it, wherever the set still has the two tracks one after the other: a
`blend` when both were heard together for 8 seconds or more, otherwise `unknown` (a fade the
fingerprints miss can look like a cut), with how long they overlapped, how the keys heard relate
and how much the tempo changed.
Next to an unidentified track it says only how long they overlapped.

A set record holds up to 500 tracks: `sets publish` refuses a longer set, so drop some first
(`sets edit --drop`). A track with every field filled is under 1.5 KB even with names as long as the
Lexicon takes, so 500 fit the 1 MB a data server takes in a record. A data server not updated
since May 2026 takes 150 KB: about 160 fully tagged tracks with long names, or 290 with typical
ones. The plan says when a record is bigger than that.

With teal.fm plays on, a track you listen to while preparing goes to your account as a teal.fm play
(`fm.teal.feed.play`) once you've heard half of it (all of a track under two minutes, four minutes
at most). Only an identified track goes: one with an ISRC or a recording MusicBrainz ID, a title
and an artist, that your profile doesn't hide. What it hides is kept in the store, so while that
can't be read, or there's no store yet, none goes. A listen is written once, keyed by when it
started, and nothing is backfilled. Plays are off until you turn them on (`account.teal.set` in the
[sidecar](sidecar.md)), which asks to sign in again for permission to write them.

The record types are Lexicons in the repo's [`lexicons/`](../../../lexicons/computer/localnetwork/):
My Settings and a library's lock are locallibrary's own (`locallibrary/`), and the profile, set,
recording, Picks and shared playlist are DJ records Local Network's tools share (`dj/`, with the
definitions they use in `dj/defs.json`). The address Lexicon they use is [Lexicon Community](https://tangled.org/lexicon.community/lexicons)'s, fetched from
where Lexicon Community publishes it and kept on this computer for a week. Each record is checked against its Lexicon before it's written. Everything published is public
and copied around the network: deleting a record later doesn't delete the copies.

## Where records are read

Everything locallibrary reads from the network comes from Local Network's directory, the
[HappyView](https://happyview.localnetwork.computer) AppView the website uses, never from an
account's data server or Bluesky's: what's published in a record's place before a publish, My
Settings for `settings import --from-handle` and `--from-account`, the keys the player loads after
signing in and imports, and the space bug reports go to. Writes still go to your account's data server, which is otherwise only asked to sign you in
(found from your handle or DID), to check the session, and for the tokens that have the website
re-read your records (below) or say which [feature flags](#feature-flags) are on for you. A handle
is found from its own DNS record or
`https://<handle>/.well-known/atproto-did`, never by asking Bluesky.

The directory hears of each record as it's written, a moment later. Publishing replaces only the
version the directory showed, so a publish made in that moment, or over a record the directory
doesn't have, is refused with nothing written: run it again in a minute. Records you published
before the directory kept them aren't there until it reads your account again: the first publish
or import from your account on a computer asks Local Network's website to have it do that, with a
token your account's server signs for that one request, and waits a few seconds. If that can't be
done (the website doesn't answer, the directory is still reading, or the session was signed in
before publishing's permission set allowed it), the plan says so and the next one asks again.
Someone else's settings the directory doesn't have can't be imported until they publish from locallibrary again.
`LOCALLIBRARY_HAPPYVIEW_URL` and `LOCALLIBRARY_WEBSITE_URL` name another directory and website
(for development).

## Feature flags

```bash
locallibrary account flags              # which flags are on for you, and since when
locallibrary account flags --refresh    # ask now
```

Local Network turns new things on for some accounts first, with the same flags on the website and
here. A flag is on when it's on for everyone, when it names your account or a group you're in, or
when your DID falls inside its percentage, the sum the website does (`flags/README.md` in the repo).
Signed out, a flag is on only once it's on for signed-out visitors: staff turn that on last, after
every account has it, and a kill switch has it whenever every account does, everyone or 100%. A
flag staff turned off is off for everyone.

Only a command that depends on a flag asks, and nothing else goes to the network because of them.
The website's answer is kept in `flags.json` in the store folder for an hour, or until the next
check after you sign in, which asks again as your account. Between attempts it waits 15 minutes,
and offline the last answer holds for two weeks. After that, or with no answer at all, every flag
is off. Signing out removes the file.

The website says which flags name you in answer to a token your account's server signs. A session
signed in before locallibrary asked for that token sees flags on for everyone and percentages, and
`account flags` says so until you sign in again; the session keeps working either way. Builds
without the account have every flag off, and don't read the file. `LOCALLIBRARY_WEBSITE_URL` names another website (for
development).

## Reporting a bug

```bash
locallibrary bug                                      # asks for a title and what happened
locallibrary bug --title "Sync stops at 99%" -m "It stopped while copying to SD."
```

`locallibrary bug` reports a bug with what GitHub's bug form asks about filled in: the version, as
`locallibrary --version` prints it, the operating system, and how locallibrary was installed when
it can tell (Homebrew, `cargo install` or the installer script).

Signed in, it posts the report from your account to Local Network's space on
[userinput.app](https://userinput.app), a feedback site built on the AT Protocol. It asks for a
title and what happened (or takes `--title` and `--message`), shows the report and asks before
posting it, then prints its link. The report is an `app.userinput.discussion` record in your own
repository, tagged `bug` and `locallibrary`: like anything published, anyone can read it. Its
Lexicon is userinput.app's, fetched from where userinput.app publishes it, as is the AT
Protocol's `com.atproto.repo.strongRef` it uses, and each report is checked against it before it's posted:
titles take up to 300 characters and the rest up to 10,000. The first time, it asks you to sign in again
to allow it (`repo:app.userinput.discussion?action=create`: creating bug reports, not changing or
deleting them, and nothing else in the account). Signing in again keeps what the session allowed
already, publishing included; `--paste`, `--no-browser` and `--timeout` work as for `account
login`. Plain sign-in and publishing never ask for it.

Signed out, built without the account, while Local Network has reports paused (the
`pauseLocallibraryBugReports` [feature flag](#feature-flags)), or when posting doesn't work out (you'd rather not sign in
again, there's no terminal to ask in, the server refused), it opens GitHub's bug report form in the
browser, filled in, with what you typed. `--no-browser` prints its link instead, and `--json` prints
`{"url", "opened"}`. A report that was posted prints, with `--json`, the plan and `{uri, cid, url}`.

Reports go to Local Network's space on userinput.app,
`at://did:plc:d42l64gsczg6qh2vo243xv5l/app.userinput.space/3n33aeu7wv42s` (`SPACE` in
[`crates/locallibrary/src/atmosphere/bug_report.rs`](../../../crates/locallibrary/src/atmosphere/bug_report.rs)).
`LOCALLIBRARY_USERINPUT_SPACE` names another (`at://<DID>/app.userinput.space/<record key>`;
anything else is refused). The report points at the space's current version, which locallibrary
reads from Local Network's directory when it posts.
