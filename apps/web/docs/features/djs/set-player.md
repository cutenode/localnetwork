# Set player

Sets with a recording play on the site, with the tracklist following along and a track's start to jump to. The server picks what plays when someone presses Play (`/sets/<did>/<rkey>/player.json`): the set's `recording` record first (an `fm.plyr.track`, read from the DJ's repo at the version the set points at, whose file comes from plyr.fm's CDN, or plyr's own player when the file isn't public; or a `computer.localnetwork.dj.recording` on the DJ's PDS, streamed through `/media/audio/<did>/<cid>`), then its links (archive.org downloads play directly, SoundCloud, Mixcloud, YouTube and plyr.fm in their own players). Audio the page plays itself always wins over a platform's player.

While the `pauseRecordingStream` flag is on, a recording on a PDS is left out, so the links play, and `/media/audio` answers 503 without reading anything.

SoundCloud's and Mixcloud's widget APIs let the tracklist follow those players too. `/sets/<did>/<rkey>/chapters.json` serves the tracklist as Podcasting 2.0 JSON chapters. The recording record's cover art (an https `imageUrl`, in an `fm.plyr.track` or a `computer.localnetwork.dj.recording`) shows in the system's media controls.
