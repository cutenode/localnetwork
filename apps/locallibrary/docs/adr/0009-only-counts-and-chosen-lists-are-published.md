# Only counts and what the DJ picks one by one are published

Everything in an Atmosphere account's repository is public and copied around the network, and
nothing published can be taken back from the copies. locallibrary reads far more than a DJ would
want public: every file path, every history list, ratings, comments, notes, and what was played
at practice. So what it publishes is limited to what the DJ chose, and to counts that describe a
style without being an inventory.

A published record holds aggregate counts, things the DJ picks one by one, or both. It never holds
file paths, drive or history-list names, ratings, comments, the DJ's notes, exact dates beyond a
set's day, or play history beyond the sets the DJ chose. A track list goes out only when the DJ
put each track on it: a set they declared, their Picks, or a playlist they chose to share. A
track the DJ hides stays unnamed wherever it appears, with only its place kept.

teal.fm plays are the one exception, and only once the DJ turns them on: each prep listen that
counts goes out as an `fm.teal.feed.play`, with the exact time it started (in its `playedTime` and
its record key). That's a play history and its exact dates, which is what teal.fm is for, so it's
off by default, asks for its own grant, and never includes a track the profile hides.

These are every record type locallibrary publishes to the DJ's own repository, which anyone can
read. A new one, or a new section of the profile, needs a change to this ADR first.

| Record | What it holds |
| --- | --- |
| `computer.localnetwork.dj.profile` | The profile's publishable sections, each opt-in or opt-out: Sets (how many, and since which year), Energy, Genres, Artists, Era and Library (counts over the library, each track once), and Players (the models in `players.json`). Counts round down to round numbers unless the DJ asks for exact ones. |
| `computer.localnetwork.dj.set` | One set the DJ declared and chose to publish: its day, place, who they played with, where to listen, and its tracks in order, with the ones they hid unnamed. |
| `computer.localnetwork.dj.recording` | A set's recording, when the DJ uploads it. |
| `computer.localnetwork.dj.picks` | The DJ's Picks: tracks they put on it one by one. |
| `computer.localnetwork.dj.playlist` | A playlist the DJ chose to share, with its tracks in order. |
| `computer.localnetwork.locallibrary.settings` | My Settings: a settings profile's base values. Per-drive overrides stay on the computer. |
| `computer.localnetwork.locallibrary.keybinds` | The player's keybinds, so they can be imported by handle. Its Lexicon and its permission come with the player's keys. |
| `computer.localnetwork.locallibrary.lock` | A lock of a library's snapshot, under the label the DJ gave it: the library's fingerprint, its content root, and how many tracks and bytes it holds. Never paths, playlist names or a hash per file. |
| `app.userinput.discussion` | A bug report the DJ writes and sends, pointing at Local Network's space on userinput.app. |
| `fm.teal.feed.play` | One prep listen, past teal.fm's threshold, for an identified track: one with an ISRC or a recording MusicBrainz ID, that the profile doesn't hide. Off until the DJ turns it on, with its own scope. |

Plugins write their own records (a plyr.fm track for a recording, say), and each one names the
record types it writes in its manifest, which the DJ agrees to when they turn it on.

What locallibrary keeps in a space isn't published, and this rule doesn't govern it: the DJ's
personal space (`computer.localnetwork.space.personal`, which only they read, holding the
`computer.localnetwork.locallibrary` draft, preferences, history, playlist and prep records), and a
set shared with the DJ's managers before it's published (`computer.localnetwork.dj.setDraft`, in
the DJ's repository in their project's backstage, which only the project's managers read, notes
and all). A personal-space record holds what locallibrary keeps as JSON text: the data server
checks nothing inside it, and its shape changes with locallibrary rather than through its Lexicon,
so a record a newer version wrote is left as it is.

The profile's other sections (tempo, set shape, mixing, keys, labels, signature tracks, prep and
player style) describe what was played, which locallibrary sees only in part: the sets it was told
about and the history lists on drives it read. They stay on the computer.

## Considered options

- Aggregate counts and chosen sets only, as this was first decided: Picks and shared playlists are
  track lists, and the DJ asked for both. Picking tracks one by one is the same choice as declaring
  a set, so they fall under the same rule.
- A list of what's never published instead of what is: a new record type would be allowed until
  someone noticed, which is the wrong default for data that can't be taken back.
- Leaving the rule in `document.rs` and the record writers: it decides what leaves a DJ's computer,
  and code changes without anyone rereading why.
