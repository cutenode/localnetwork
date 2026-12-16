// The locallibrary RPC sidecar's types, made from schema.json by `locallibrary rpc --emit-schema`.
// Don't edit: regenerate it.

/** The protocol these types describe (`initialize` answers it). */
export const PROTOCOL = 1;

/** No parameters: `{}`, or none. */
export type NoParams = Record<string, never>;

/** `rpc.describe`. */
export type DescribeRequest = {
  /** One method; default every method. */
  method?: string | null;
};

/** `$/cancel`: stop a running request at its next safe point. */
export type CancelRequest = {
  /** The request's id (a notification, which has none, can't be cancelled). */
  id?: RequestId | null;
};

/**
 * A JSON-RPC request's id: a string or a number. Only describes ids in the schema: they're
 * passed through as they came.
 */
export type RequestId = number | string;

/** `events.subscribe`. */
export type Subscribe = {
  /** Event kinds (`drive.attached`) or groups (`drive`, `vault`, `job`, `watch`); empty: all. */
  kinds?: string[];
  /**
   * How often drives and the vault are looked at, in milliseconds (at least 100; default
   * 1000).
   */
  interval_ms?: number | null;
};

/** `watch.start`'s parameters (see [`super::WatchOptions`]). */
export type StartWatch = {
  /** Pull drives that hold changes the vault lacks. */
  pull?: boolean;
  /** Then sync the rest of the drive's group from it. */
  sync_group?: boolean;
  /** How long a drive must go unchanged before it's looked at, in milliseconds. */
  settle_ms?: number | null;
  /** How often drives are polled, in milliseconds (at least 100). */
  interval_ms?: number | null;
};

/** `watch.stop`. */
export type StopWatch = {
  /** Stop what it's doing too, instead of letting it finish. */
  cancel?: boolean;
};

/** `shutdown`. */
export type Shutdown = {
  /** Cancel running requests instead of waiting for them. */
  cancel?: boolean;
};

export type ListDrives = {
  /** Include mounted volumes without a rekordbox export (possible sync targets). */
  all?: boolean;
};

export type DriveRef = {
  drive: string;
};

export type AdoptDrive = {
  drive: string;
  name?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * Accepted by every method that writes, with its other parameters (the contract lists it with
 * each method's own).
 */
export type WriteOptions = {
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** `*.apply` by the id of the plan `*.plan` returned: applies exactly that plan, once. */
export type ApplyPlan = {
  plan_id: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** `drive.contents`, optionally paged: without `offset` or `limit` every track comes, as before. */
export type DriveContentsRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  offset?: number | null;
  limit?: number | null;
};

export type LibraryRef = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
};

export type TracksGet = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  ids: number[];
};

export type TracksQuery = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  /** See [`crate::query`]. */
  filter?: string | null;
  /** Only tracks in this playlist, in its order (unless `sort` is given). */
  playlist?: string | null;
  /** E.g. `key,bpm` or `-rating`. */
  sort?: string | null;
  offset?: number;
  limit?: number | null;
};

export type AnalysisRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  track: number;
  waveform?: WaveformChoice;
  encoding?: WaveformEncoding;
};

/** Which waveforms `track.analysis` and `tracks.analysis` send. */
export type WaveformChoice =
  | ("none" | "all")
  /** The whole-track overview. */
  | "preview"
  /** The scrolling one, which is large: about 150 columns a second. */
  | "detail";

/** How waveforms are sent. */
export type WaveformEncoding =
  /** Each column as an object: the original shape, large (4-5 MB for a scrolling waveform). */
  | "json"
  /** Packed bytes in base64 ([`PackedWaveform`]), a few bytes a column. */
  | "base64";

/** [`AnalysisRequest`] for several tracks, without waveforms unless asked. */
export type TracksAnalysisRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  /** At most 100 ([`MAX_ANALYSES`]). */
  ids: number[];
  /**
   * `none` (the default) or `preview`: scrolling waveforms, megabytes each, come one track at
   * a time from `track.analysis`.
   */
  waveform?: WaveformChoice;
  encoding?: WaveformEncoding;
};

export type PluginFieldsRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  /** Only these tracks, in this order (every track when left out). */
  tracks?: number[] | null;
  /** Only this plugin's fields. */
  plugin?: string | null;
};

/**
 * Which tracks an operation targets: the tracks that fit every field given, so a playlist and a
 * filter together pick the playlist's tracks the filter matches. At least one field must be set,
 * and a blank query, filter, album, playlist or history list is refused rather than taken to
 * mean every track.
 */
export type TrackDetailsRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  ids?: number[];
  /** Matches "artist - title" or path substrings; must match at least one track. */
  query?: string | null;
  playlist?: string | null;
  /** Every track whose album has this name. */
  album?: string | null;
  /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
  filter?: string | null;
  /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
  paths?: string[];
  /** The tracks of a history list (what a player recorded), by name. */
  history?: string | null;
};

export type MatchesRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  track: number;
  limit?: number | null;
};

export type UndoListRequest = {
  /**
   * Only this drive's changes [default: every mounted drive's, and art embedded on this
   * computer].
   */
  drive?: string | null;
};

export type UndoRequest = {
  /**
   * The drive [default: the mounted drive holding `undo_copy`, else the only mounted drive with
   * undo copies].
   */
  drive?: string | null;
  /**
   * Go back to before this change, by its id in [`undo_list`], taking back every later one on
   * its drive too [default: the last change].
   */
  undo_copy?: string | null;
  /**
   * Put it back even if the drive changed since its change, an undo copy made since is gone, or its
   * database lists audio that's no longer on the drive (the library was replaced since).
   */
  force?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ComparePair = {
  left: string;
  right: string;
};

export type SyncRequest = {
  left: string;
  right: string;
  direction?: Direction;
  /** Accept a low-confidence "newer" verdict in auto mode. */
  allow_low_confidence?: boolean;
  verify?: boolean;
  keep_extra?: boolean;
  delete_first?: boolean;
  /** Write to an archive or retired drive (see [`crate::fleet::Role`]). */
  overwrite_archive?: boolean;
  /**
   * With an explicit direction: the target came back from a set, so save it in the vault
   * first (as an automatic sync does; see [`SyncPreview::after_set`]).
   */
  keep_player_changes?: boolean;
};

export type Direction =
  /** Copy from whichever side is newer (refuses when that can't be determined). */
  | "auto"
  /** Copy left -> right regardless. */
  | "left_to_right"
  /** Copy right -> left regardless. */
  | "right_to_left";

/** Sync any number of drives: the single newest one is copied onto all the others. */
export type SyncManyRequest = {
  /** Drives, or an export's name for its mounted clones (but archive and retired ones). */
  drives: string[];
  allow_low_confidence?: boolean;
  verify?: boolean;
  keep_extra?: boolean;
  delete_first?: boolean;
  overwrite_archive?: boolean;
};

/**
 * Sync a drive group: every mounted member of an export's group (not archive or retired drives)
 * from the newest of them, which should be the primary.
 */
export type SyncSetRequest = {
  /**
   * The export whose group to sync [default: the only group with two or more drives mounted;
   * with several, refused as `choose_export`, listing them].
   */
  export?: string | null;
  allow_low_confidence?: boolean;
  verify?: boolean;
  keep_extra?: boolean;
  delete_first?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PullRequest = {
  drive: string;
  /** The export to pull into [default: the drive's, else a new one named after the drive]. */
  export?: string | null;
  /**
   * Start a new export when no export has the name `export` gives. Without it, an unknown
   * name is refused, so a typo doesn't start a new export.
   */
  new_export?: boolean;
  message?: string | null;
  /**
   * Label the snapshot (see [`Vault::add_label`]); when the drive is already saved, the label
   * goes on the snapshot it matches.
   */
  label?: string | null;
  force?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PushRequest = {
  drive: string;
  export?: string | null;
  snapshot?: string | null;
  force?: boolean;
  verify?: boolean;
  keep_extra?: boolean;
  delete_first?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type MergeRequest = {
  source: string;
  target: string;
  playlists?: PlaylistMode;
  /** Folder name for [`PlaylistMode::Folder`] (default: the source drive's name). */
  folder_name?: string | null;
  /**
   * Only merge these source playlists (paths like `Sets/Warmup` or unique names) and the
   * tracks in them. Empty = everything.
   */
  only_playlists?: string[];
  match_mode?: MatchMode;
  /**
   * Also bring the source's history playlists (what players recorded during a set) across,
   * except ones the target already has.
   */
  history?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PlaylistMode =
  /** Recreate the source's playlist tree inside a new folder (default). */
  | "folder"
  /** Merge into playlists with the same folder path, creating missing ones. */
  | "by_name"
  /** Only add tracks. */
  | "none";

export type MatchMode =
  /** Same path + size, or same artist/title/duration (default). */
  | "metadata"
  /** Same path + size only. */
  | "path";

export type ConvertRequest = {
  drive: string;
  to: Target;
  /**
   * Rebuild the target database if the drive already has one, dropping what only it has.
   * Otherwise it keeps what it has and gains what it lacks.
   */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** Which database to build. */
export type Target =
  /** `exportLibrary.db`, from `export.pdb`. */
  | "one_library"
  /** `export.pdb`, from `exportLibrary.db`. */
  | "device_library";

export type HistoryRequest = {
  export: string;
  limit?: number | null;
};

/** `vault.gc` with a request (rather than a `plan_id`). */
export type GcRequest = {
  /** Say what would go, without deleting it. */
  dry_run?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PruneOptions = {
  /** Keep each export's newest N snapshots. */
  keep_last?: number | null;
  /** Keep the newest snapshot of each of the last N days that have one. */
  keep_daily?: number | null;
  /** Keep the newest snapshot of each of the last N weeks that have one. */
  keep_weekly?: number | null;
  /** Only this export (name or id) [default: every export]. */
  export?: string | null;
  /** Say what would go, and remove nothing (for callers that plan and prune in one go). */
  dry_run?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type VaultCopyRequest = {
  /** Where the copy goes: a folder on a NAS, another disk, a cloud-synced folder. */
  path: string;
  /**
   * Also remove from the copy what the vault no longer has (pruned or collected snapshots,
   * and files nothing in the vault uses).
   */
  mirror?: boolean;
  /** Re-hash the files the copy has already, copying again any that changed. */
  verify?: boolean;
  /**
   * Copy over a copy that was written to since it was last copied to (with `--vault`), or that
   * has snapshots the vault doesn't.
   */
  force?: boolean;
  /** Say what would be copied, and copy nothing. */
  dry_run?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type LabelRequest = {
  label: string;
  /** The snapshot to label: an id prefix or another label. Not needed with `remove`. */
  snapshot?: string | null;
  /** Take the label off instead. */
  remove?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** `snapshot.contents`, optionally paged as `drive.contents` is. */
export type SnapshotContentsRequest = {
  /** A label, or an id or its first 4 or more characters, with or without `snapshot:` in front. */
  snapshot: string;
  offset?: number | null;
  limit?: number | null;
};

export type ServeOptions = {
  /**
   * Stay on the local network: no relays, so only computers that can reach this one directly
   * can fetch.
   */
  local_only?: boolean;
};

/** `vault.fetch`: the code to fetch with, and what to fetch. */
export type FetchRequest = {
  /** The share code the other computer's `vault.serve` gave (its `ready` event). */
  code: string;
  /** Exports to fetch, by name or id on the other computer. Empty: all of them. */
  exports?: string[];
  /** Stay on the local network: no relays. */
  local_only?: boolean;
  /** Say what would be copied, and copy nothing. */
  dry_run?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RenameExport = {
  /** The export's name (any case) or id. */
  export: string;
  name: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type EditRequest = {
  drive: string;
  edits: Edit[];
  /**
   * Skip edits that no longer apply (with a warning) instead of failing: for replaying
   * recorded edits after a new export.
   */
  lenient?: boolean;
  /** Don't record the edits in the drive's journal. */
  no_journal?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * One change to a drive's export. Playlists are given as paths (`Folder/Name`) or unique
 * names; positions in a playlist count from 1.
 */
export type Edit =
  /**
   * Create a playlist (or folder) at `path`, creating missing folders above it. Nothing
   * happens if it exists already.
   */
  | {
    op: "create_playlist";
    path: string;
    folder?: boolean;
  }
  | {
    op: "rename_playlist";
    playlist: string;
    name: string;
  }
  /**
   * Move a playlist or folder into folder `into` (the top level when absent or empty), at
   * `position` among its new siblings (the end when absent).
   */
  | {
    op: "move_playlist";
    playlist: string;
    into?: string | null;
    position?: number | null;
  }
  /**
   * Delete a playlist, or a folder with everything in it. Tracks stay in the library unless
   * `with_tracks`: then tracks no playlist outside it (and no history list) uses go too, with
   * their files, as when removing a guest's playlist after a back-to-back set.
   */
  | {
    op: "delete_playlist";
    playlist: string;
    with_tracks?: boolean;
  }
  /**
   * Add tracks at `position` (the end when absent). Tracks already in the playlist are left
   * out unless `allow_repeats`.
   */
  | {
    op: "add_tracks";
    playlist: string;
    tracks: TrackSelector;
    position?: number | null;
    /** Order the added tracks (see [`query::parse_sort`]). */
    sort?: string | null;
    allow_repeats?: boolean;
  }
  /** Remove every entry of the selected tracks and/or the entries at `positions`. */
  | {
    op: "remove_tracks";
    playlist: string;
    tracks?: TrackSelector | null;
    positions?: number[];
  }
  /** Move the entries at `positions` (kept in their order) so the first lands at `to`. */
  | {
    op: "move_tracks";
    playlist: string;
    positions: number[];
    to: number;
  }
  /**
   * Make a playlist hold exactly the selected tracks (a query or filter may select none),
   * optionally sorted and limited. With `create`, the playlist at exactly that path, made if
   * missing. Rule-based playlists use this.
   */
  | {
    op: "set_tracks";
    playlist: string;
    tracks: TrackSelector;
    sort?: string | null;
    limit?: number | null;
    create?: boolean;
  }
  /**
   * Make a playlist's entries exactly these audio files (device paths) in this order, repeats
   * and all; none empties it. With `create`, the playlist at exactly that path, made (with
   * missing folders above it) if missing. Imported tracklists are made this way. The journal
   * records these edits this way: filling a playlist (`SetTracks`), ordering it for mixing
   * (`PlanSet`), and removing or moving entries whose files have other entries in it too.
   */
  | {
    op: "set_entries";
    playlist: string;
    paths: string[];
    create?: boolean;
  }
  /** Reorder a playlist (see [`query::parse_sort`]). */
  | {
    op: "sort_playlist";
    playlist: string;
    by: string;
  }
  /**
   * Drop repeated entries (the first stays); with `recordings`, also other copies of the same
   * recording (artist, title and duration).
   */
  | {
    op: "dedupe";
    playlist: string;
    recordings?: boolean;
  }
  /**
   * Order a playlist for mixing (see [`harmony::order_set`], with how sure each key is from
   * the keys an analyzer heard already, see [`crate::sound::key_confidences`]): in place, or
   * into a new playlist at `into`.
   */
  | {
    op: "plan_set";
    playlist: string;
    start?: TrackSelector | null;
    into?: string | null;
  }
  | {
    op: "edit_tracks";
    tracks: TrackSelector;
    fields: TrackFields;
  }
  /**
   * Delete tracks with their playlist and history entries, and (unless `keep_files`) their
   * audio, analysis and artwork files when no other track uses them. A track goes with every
   * row of its audio file, in each database; a path may name one only the drive's other
   * database lists (OneLibrary, drifted from `export.pdb`), which is deleted there.
   */
  | {
    op: "delete_tracks";
    tracks: TrackSelector;
    keep_files?: boolean;
  }
  /**
   * Delete tracks as `delete_tracks` does, leaving their files out of the undo copy: for tracks
   * rekordbox's next export puts back, whose copies would only fill the drive. Undoing brings
   * the tracks back without their files, until that export. Only a plugin with the
   * `library:delete-without-undo-copy` capability can ask for it: `edit.plan` refuses it.
   */
  | {
    op: "delete_without_undo_copy";
    tracks: TrackSelector;
  }
  /**
   * Replace one copy of a recording with another: playlist and history entries (and My Tags)
   * move to `keep`, then `duplicate` is deleted unless `keep_duplicate`.
   */
  | {
    op: "replace_track";
    duplicate: TrackSelector;
    keep: TrackSelector;
    keep_duplicate?: boolean;
  }
  /**
   * Point one track at another audio file on the drive (a device path), as when its file was
   * moved or renamed: in both databases and in the analysis files that record it. With `file`,
   * the file is another encoding of the recording (a lossless copy of an MP3): the rows take
   * its format, size, sample rate, bit depth and bit rate, and with `shift_ms` its cues and
   * beat grid move by that much, for audio that starts at another point.
   */
  | {
    op: "set_path";
    track: TrackSelector;
    path: string;
    file?: AudioFile | null;
    shift_ms?: number;
  }
  /** Delete history lists (what players recorded) by name, or all of them. */
  | {
    op: "delete_history";
    names?: string[];
    all?: boolean;
  }
  /**
   * Delete history lists, each the one with exactly its name and entries. The journal records
   * deleting history lists this way, so a replay leaves lists players recorded since, under a
   * reused name too.
   */
  | {
    op: "delete_history_lists";
    lists: HistoryListName[];
  }
  /**
   * A My Tag edit (see [`crate::tags`]), its tracks named by file. `tags` edits are recorded
   * this way too.
   */
  | ({
    op: "my_tag";
  } & ({
    action: "add";
    tag: string;
    tracks: string[];
  } | {
    action: "remove";
    tag: string;
    tracks: string[];
  } | {
    action: "rename";
    tag: string;
    to: string;
  } | {
    action: "delete";
    tag: string;
  }))
  /**
   * A cue edit (see [`crate::cue_edit`]) on the tracks of these audio files (device paths).
   * `cues` edits are recorded this way too.
   */
  | {
    op: "cues";
    tracks: string[];
    change: CueChange;
  }
  /**
   * Give tracks this artwork, scaled to the sizes players show (see [`crate::artwork`]). The
   * journal records the tracks by file and the image as staged on the drive.
   */
  | {
    op: "set_artwork";
    tracks: TrackSelector;
    image: ImageSource;
  }
  /**
   * Write a beat grid, phrases or a waveform into the analysis files of the track of this
   * audio file (a device path, see [`crate::analysis_edit`]). Planned, a grid brings the
   * track's BPM with it (an `edit_tracks`); the journal records a waveform as staged on the
   * drive.
   */
  | {
    op: "set_analysis";
    track: string;
    /** The beat grid: each beat's number in its bar (1-4), the tempo there and its time. */
    beats?: Beat[] | null;
    /** The phrases, named as the track's mood names them. */
    phrases?: SongStructure | null;
    waveform?: WaveSource | null;
  };

/**
 * Which tracks an operation targets: the tracks that fit every field given, so a playlist and a
 * filter together pick the playlist's tracks the filter matches. At least one field must be set,
 * and a blank query, filter, album, playlist or history list is refused rather than taken to
 * mean every track.
 */
export type TrackSelector = {
  ids?: number[];
  /** Matches "artist - title" or path substrings; must match at least one track. */
  query?: string | null;
  playlist?: string | null;
  /** Every track whose album has this name. */
  album?: string | null;
  /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
  filter?: string | null;
  /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
  paths?: string[];
  /** The tracks of a history list (what a player recorded), by name. */
  history?: string | null;
};

/**
 * New values for track details; fields left out stay as they are, and an empty name clears
 * artist, album, genre, label, key and the like (an empty ISRC or release date clears it too).
 */
export type TrackFields = {
  /** The title. */
  title?: string | null;
  /** The artist, as one credit (`A feat. B`). */
  artist?: string | null;
  /** The album's title. */
  album?: string | null;
  /** The databases keep it with the album, so a track needs one (given here too, or its own). */
  album_artist?: string | null;
  /** The genre. */
  genre?: string | null;
  /** The record label. */
  label?: string | null;
  /** The key, in any notation rekordbox shows. */
  key?: string | null;
  /** The remixer. */
  remixer?: string | null;
  /** The original's artist, for a remix or a cover. */
  original_artist?: string | null;
  /** The composer. */
  composer?: string | null;
  /** The comment tag. */
  comment?: string | null;
  /** The mix's name (`Extended Mix`). */
  mix_name?: string | null;
  /** 0-5 stars. */
  rating?: number | null;
  /** A colour name (`aqua`), rekordbox's number (1-8), or `none`. */
  color?: string | null;
  /** The release year. */
  year?: number | null;
  /** How many times it's been played. */
  play_count?: number | null;
  /** Its number on its album. */
  track_number?: number | null;
  /** Its album's disc number. */
  disc_number?: number | null;
  /**
   * 1-999.99, kept to hundredths as rekordbox keeps it. The beat grid in the analysis files,
   * which players count beats by, stays as it is.
   */
  bpm?: number | null;
  /** Like `GBDUW0000059`: two letters, three letters or digits, and seven digits. */
  isrc?: string | null;
  /** `YYYY-MM-DD`. */
  release_date?: string | null;
};

/** What a track's rows say about its audio file, for a track pointed at another encoding. */
export type AudioFile = {
  /** Size in bytes. */
  size: number;
  /** Sample rate, in Hz. */
  sample_rate: number;
  /** Bits per sample. */
  bit_depth: number;
  /** kbps. */
  bitrate: number;
};

/** A history list as the journal names it. */
export type HistoryListName = {
  name: string;
  /** Its entries' audio files (device paths), in order. */
  tracks: string[];
};

/**
 * A cue edit as the drive's journal records it (see [`crate::edit::journal`]): a copy's source
 * by its audio file (a device path), like the tracks edited, so a replay on a later export, where
 * ids differ, finds them.
 */
export type CueChange =
  | {
    set: SetCue;
  }
  /** Several cues set in turn, each as `set` sets one (what an import adds to a track). */
  | {
    set_many: SetCue[];
  }
  | {
    update: UpdateCue;
  }
  | {
    delete: CueRef;
  }
  | {
    copy: {
      from: string;
    };
  }
  | {
    carry: {
      from: string;
      shift_ms: number;
    };
  }
  /**
   * Recorded as the style, not the cues, so a replay places them on the grid and phrases the
   * track has then.
   */
  | {
    auto: AutoCues;
  };

/**
 * Add a cue, or replace the hot cue in its slot (or the memory cue at its position). A replaced
 * cue keeps its name and colour unless new ones are given.
 */
export type SetCue = {
  /** The hot cue slot; a memory cue when absent. */
  hot_cue?: HotCue | null;
  at: CuePosition;
  /** Move a time to the nearest beat of the grid. */
  snap?: boolean;
  /** Make it a loop this many beats long (a whole number, or 0.5, 0.25...). */
  loop_beats?: number | null;
  name?: string | null;
  /** See [`set_color`]. */
  color?: string | null;
};

/** A hot cue slot, A-H (written as its letter). */
export type HotCue = string;

/** A position in a track. */
export type CuePosition =
  /** Milliseconds from the start. */
  | {
    ms: number;
  }
  /** A beat of the track's beat grid, counting from 1. */
  | {
    beat: number;
  };

/** Rename and/or recolour cues (`""` clears a name, `"none"` a colour). */
export type UpdateCue = {
  cue: CueRef;
  name?: string | null;
  color?: string | null;
};

/** Which existing cues an edit is about. */
export type CueRef =
  /** `{"hot": "B"}` */
  | {
    hot: HotCue;
  }
  /** `{"memory": {"ms": 62500}}`: the memory cue nearest the position (within 0.1 s). */
  | {
    memory: CuePosition;
  }
  /** Every cue. */
  | "all";

/** What `cues auto` does to the tracks it's given. */
export type AutoCues = {
  style: CueStyle;
  /**
   * Replace hot cues already in the slots the style uses (by letter). Without it they're kept
   * and the style's cue there is left out. A memory cue within a bar of the first downbeat is
   * the track's first cue either way, and is never replaced.
   */
  overwrite?: boolean;
};

/**
 * Where a style puts cues. Every style puts a memory cue on the first downbeat, named as
 * rekordbox names its own (`1.1Bars`).
 */
export type CueStyle =
  /** Only the memory cue on the first downbeat, as rekordbox's first cue does. */
  | "first-cue"
  /**
   * Hot cues A-H on where each new phrase starts (a run of the same kind is one), named after
   * the phrase: hot cues from phrase analysis as rekordbox offers them, not yet checked against
   * tracks rekordbox gave its own.
   */
  | "rekordbox"
  /**
   * Hot cue A in green on the first downbeat and hot cues H, G and F in pink on the first three
   * choruses (H the earliest).
   */
  | "intro-chorus";

/** The image an artwork edit gives tracks (see [`crate::edit::Edit::SetArtwork`]). */
export type ImageSource =
  /** An image file on this computer, or an audio file whose embedded art to use. */
  | {
    path: string;
  }
  /** The image file's bytes, in base64. */
  | {
    base64: string;
  }
  /**
   * An image staged on the drive (`.locallibrary/artwork/<hash>.jpg`, a JPEG of the larger
   * size players show), by its hash: how the journal records the others.
   */
  | {
    staged: Hash;
  };

/** A BLAKE3 hash, as 64 lowercase hex characters. */
export type Hash = string;

/** One beat of a track's beat grid. */
export type Beat = {
  /** Position in the bar, 1-4. */
  beat_number: number;
  /** The tempo at this beat, in beats per minute. */
  bpm: number;
  /** When the beat falls, in milliseconds from the start of the track. */
  time_ms: number;
};

/** rekordbox's phrase analysis (`PSSI`, in `.EXT`). */
export type SongStructure = {
  /** The track's mood, which names its phrases. */
  mood: Mood;
  /** The phrases, in order in rekordbox's files. A plugin's may come in any order. */
  phrases: Phrase[];
};

/** rekordbox's overall classification of a track, which decides how phrases are named. */
export type Mood =
  /** Phrases are intro, up, down, chorus and outro. */
  | "high"
  /** Phrases are intro, verses 1 to 6, bridge, chorus and outro. */
  | "mid"
  /** Phrases are intro, verses 1 and 2, bridge, chorus and outro. */
  | "low";

/** A stretch of beats of one kind in a track's song structure. */
export type Phrase = {
  /** What kind of phrase it is. */
  kind: PhraseKind;
  /** 1-based beat numbers into the beat grid; the phrase runs up to (not including) `end_beat`. */
  start_beat: number;
  /** The 1-based beat the phrase ends at, which isn't part of it. */
  end_beat: number;
  /** Beat where a fill-in leads into the next phrase. */
  fill_beat?: number | null;
};

/** What a phrase is, by rekordbox's names for it. The track's [`Mood`] decides which names it uses. */
export type PhraseKind =
  /** The intro. */
  | "intro"
  /** Build-ups, in high-mood tracks. */
  | "up"
  /** Breakdowns, in high-mood tracks. */
  | "down"
  /** A verse, by its number from 1: up to 6 in mid-mood tracks, 2 in low-mood ones. */
  | {
    verse: number;
  }
  /** A bridge, in mid- and low-mood tracks. */
  | "bridge"
  /** A chorus. */
  | "chorus"
  /** The outro. */
  | "outro"
  /** A kind number rekordbox stored that the track's mood has no name for. */
  | {
    unknown: number;
  };

/**
 * A waveform an analysis edit writes: three bands, each column's lows, mids and highs (0-255),
 * 150 columns a second ([`Bands`]), from which each of the track's waveform tags is worked out.
 */
export type WaveSource =
  /** The bands packed (three bytes a column), in base64. */
  | {
    base64: string;
  }
  /**
   * Staged on the drive (`.locallibrary/waveforms/<hash>.bands`), by its hash: how the journal
   * records the others.
   */
  | {
    staged: Hash;
  };

export type ClearEdits = {
  drive: string;
  /** Only entries recorded before this time. */
  before?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetSmartPlaylist = {
  path: string;
  filter: string;
  sort?: string | null;
  limit?: number | null;
  /**
   * Only for these exports, or the exports of these drives (names, ids or mount paths);
   * every drive when empty.
   */
  drives?: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RemoveSmartPlaylist = {
  path: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type DedupeRequest = {
  drive: string;
  /** Also find copies by audio content (see [`crate::doctor`]). */
  hash_audio?: boolean;
  /**
   * Also find copies by their sound: the same recording in another file or encoding (see
   * [`crate::doctor`]).
   */
  by_sound?: boolean;
  /**
   * Also replace tracks that only share artist, title and duration (they may be different
   * edits of a recording).
   */
  metadata?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RelocateRequest = {
  drive: string;
  /**
   * Folders to look in besides the drive (on this computer or another drive), with
   * everything below them.
   */
  folders?: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type UpgradeRequest = {
  drive: string;
  /** Folders of lossless files (on this computer or another drive), with everything below them. */
  folders: string[];
  /** Delete the lossy files the tracks used (they're kept in an undo copy first). */
  remove_old?: boolean;
  /**
   * The players the drive is for: a lossless file one of them can't play isn't used. None: the
   * ones remembered for the drive's export (none remembered: not checked).
   */
  players?: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type DeleteHistoryRequest = {
  drive: string;
  /** History lists by name; all of them when empty. */
  names?: string[];
  /** Delete lists the vault hasn't kept (`locallibrary pull` keeps them). */
  force?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PackRequest = {
  source: string;
  target: string;
  /**
   * Playlists or folders (paths) to put on the target. Empty: the selection the target was
   * last packed with.
   */
  playlists?: string[];
  /** Keep the source's history lists too. */
  history?: boolean;
  /** Leave files on the target that the packed library doesn't use. */
  keep_extra?: boolean;
  /** Write to an archive or retired drive (see [`crate::fleet::check_target`]). */
  overwrite_archive?: boolean;
  /**
   * Pack tracks the players can't play as lossless copies they can.
   * Without playlists, as the target was last packed.
   */
  transcode?: Transcode | null;
};

/** Which players a packed drive's copies are for, and how they're made. */
export type Transcode = {
  /** Player models (see `players models`); none: the ones remembered for the source's export. */
  players?: string[];
  /** The container copies are written in: AIFF unless given. */
  container?: Container;
  /**
   * Also decode lossy files the players can't play (an MP3 at 22.05 kHz) into lossless copies:
   * bigger, but no further loss. Lossy files are never encoded lossy again.
   */
  decode_lossy?: boolean;
};

/** A lossless container a copy is written in. */
export type Container =
  /** rekordbox and every player read its ID3 tags. */
  | "aiff"
  /** WAV, with ID3 tags in an `id3 ` chunk. */
  | "wav"
  /** FLAC, with Vorbis comments and pictures. */
  | "flac";

/** A My Tag edit: `{"drive": "Home", "action": "add", "tag": "Genre/Deep House", "query": "..."}`. */
export type TagsEdit = {
  drive: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
} & (
  /** Give the selected tracks a tag (`Category/Tag`), creating it where it's missing. */
  | {
    action: "add";
    tag: string;
    ids?: number[];
    /** Matches "artist - title" or path substrings; must match at least one track. */
    query?: string | null;
    playlist?: string | null;
    /** Every track whose album has this name. */
    album?: string | null;
    /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
    filter?: string | null;
    /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
    paths?: string[];
    /** The tracks of a history list (what a player recorded), by name. */
    history?: string | null;
  }
  /** Take a tag off the selected tracks. */
  | {
    action: "remove";
    tag: string;
    ids?: number[];
    /** Matches "artist - title" or path substrings; must match at least one track. */
    query?: string | null;
    playlist?: string | null;
    /** Every track whose album has this name. */
    album?: string | null;
    /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
    filter?: string | null;
    /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
    paths?: string[];
    /** The tracks of a history list (what a player recorded), by name. */
    history?: string | null;
  }
  /** Rename a tag (`Category/Tag`) or a category (`Category`). */
  | {
    action: "rename";
    tag: string;
    to: string;
  }
  /** Delete a tag, taking it off every track. */
  | {
    action: "delete";
    tag: string;
  });

/**
 * Which tracks an operation targets: the tracks that fit every field given, so a playlist and a
 * filter together pick the playlist's tracks the filter matches. At least one field must be set,
 * and a blank query, filter, album, playlist or history list is refused rather than taken to
 * mean every track.
 */
export type ListCues = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  ids?: number[];
  /** Matches "artist - title" or path substrings; must match at least one track. */
  query?: string | null;
  playlist?: string | null;
  /** Every track whose album has this name. */
  album?: string | null;
  /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
  filter?: string | null;
  /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
  paths?: string[];
  /** The tracks of a history list (what a player recorded), by name. */
  history?: string | null;
};

/**
 * Which tracks an operation targets: the tracks that fit every field given, so a playlist and a
 * filter together pick the playlist's tracks the filter matches. At least one field must be set,
 * and a blank query, filter, album, playlist or history list is refused rather than taken to
 * mean every track.
 */
export type EditCues = {
  /** The drive or library whose cues to edit; left out with `collection`. */
  drive?: string;
  /**
   * Edit rekordbox's collection on this computer instead of a drive (`{}` for rekordbox's own
   * `master.db`). It's written only while rekordbox and its agent are closed, over a fresh
   * backup in the vault; an edit made while either runs waits in the vault until both have quit.
   */
  collection?: CollectionRef | null;
  ids?: number[];
  /** Matches "artist - title" or path substrings; must match at least one track. */
  query?: string | null;
  playlist?: string | null;
  /** Every track whose album has this name. */
  album?: string | null;
  /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
  filter?: string | null;
  /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
  paths?: string[];
  /** The tracks of a history list (what a player recorded), by name. */
  history?: string | null;
  edit: CueOp;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** Which `master.db` to read, and how. */
export type CollectionRef = {
  /** Default: `$LOCALLIBRARY_MASTERDB`, else rekordbox's own (see [`masterdb::default_path`]). */
  db?: string | null;
  /**
   * SQLCipher passphrase. Default: `$LOCALLIBRARY_MASTERDB_KEY`, else the one every rekordbox
   * 6/7 installation uses.
   */
  key?: string | null;
};

/**
 * What to do to the selected tracks' cues, tagged by `op`:
 * `{"op": "set", "hot_cue": "B", "at": {"ms": 62500}, "loop_beats": 8, "name": "Drop", "color": "red"}`,
 * `{"op": "update", "cue": {"hot": "B"}, "name": "Drop"}`, `{"op": "delete", "cue": "all"}`,
 * `{"op": "copy", "from": {"ids": [12]}}`, `{"op": "auto", "style": "rekordbox"}`.
 */
export type CueOp =
  /**
   * Add a cue, or replace the hot cue in its slot (or the memory cue at its position). A replaced
   * cue keeps its name and colour unless new ones are given.
   */
  | {
    op: "set";
    /** The hot cue slot; a memory cue when absent. */
    hot_cue?: HotCue | null;
    at: CuePosition;
    /** Move a time to the nearest beat of the grid. */
    snap?: boolean;
    /** Make it a loop this many beats long (a whole number, or 0.5, 0.25...). */
    loop_beats?: number | null;
    name?: string | null;
    /** See [`set_color`]. */
    color?: string | null;
  }
  /** Rename and/or recolour cues (`""` clears a name, `"none"` a colour). */
  | {
    op: "update";
    cue: CueRef;
    name?: string | null;
    color?: string | null;
  }
  | {
    op: "delete";
    cue: CueRef;
  }
  /** Replace the selected tracks' cues with a copy of one other track's. */
  | {
    op: "copy";
    from: TrackSelector;
  }
  /** Place the cues a style puts on each track, from its own beat grid and phrases. */
  | {
    op: "auto";
    style: CueStyle;
    /**
     * Replace hot cues already in the slots the style uses (by letter). Without it they're kept
     * and the style's cue there is left out. A memory cue within a bar of the first downbeat is
     * the track's first cue either way, and is never replaced.
     */
    overwrite?: boolean;
  };

export type PlaylistRestoreRequest = {
  drive: string;
  /**
   * The playlist or folder: its path (`Folder/Name`), or its name when that's unique, as the
   * snapshot or undo copy has it.
   */
  playlist: string;
  /**
   * Where to take it from: a change's id (as [`super::undo_list`] gives it: the drive as it was
   * before that change), or a snapshot's id prefix or label [default: the newest snapshot of the
   * drive's export that has it].
   */
  from?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetSettings = {
  /** Setting key -> value id (see [`settings::SCHEMA`]). */
  values: { [key: string]: string };
  /** Make these per-drive overrides instead of base values. */
  drive?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type UnsetSettings = {
  keys: string[];
  drive?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** Writing the settings profile to several drives. */
export type SettingsApplyRequest = {
  /**
   * Drives, or exports: each of an export's mounted clones (settings are each drive's own) but
   * archive and retired ones [default: every mounted rekordbox drive but archive and retired
   * ones].
   */
  drives?: string[];
  /** Write all four files even when the profile doesn't mention their settings. */
  create_missing?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ApplySettings = {
  drive: string;
  dry_run?: boolean;
  /** Write all four files even when the profile doesn't mention their settings. */
  create_missing?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ImportSettings = {
  /** Drive to import from; `None` imports rekordbox's own "My Settings" on this computer. */
  drive?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ImportSettingsFile = {
  /** A file `settings.export` wrote (`locallibrary settings export`). */
  file: string;
  /**
   * Where one of the file's values differs from the one here, take the file's (for a list of
   * names, the file's whole list). Default: keep the one here.
   */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** One track (`track`) or several (`tracks`). */
export type ArtworkRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  track: number;
} | {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  tracks: number[];
};

/**
 * Which tracks an operation targets: the tracks that fit every field given, so a playlist and a
 * filter together pick the playlist's tracks the filter matches. At least one field must be set,
 * and a blank query, filter, album, playlist or history list is refused rather than taken to
 * mean every track.
 */
export type SetArtwork = {
  drive: string;
  /** Image file, or an audio file whose embedded art to use. */
  image: string;
  ids?: number[];
  /** Matches "artist - title" or path substrings; must match at least one track. */
  query?: string | null;
  playlist?: string | null;
  /** Every track whose album has this name. */
  album?: string | null;
  /** A filter (see [`crate::query`]) with at least one term; must match at least one track. */
  filter?: string | null;
  /** Device paths of the audio files (`/Contents/...`), as stable across exports. */
  paths?: string[];
  /** The tracks of a history list (what a player recorded), by name. */
  history?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type EmbedArtwork = {
  files: string[];
  image: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type UnembedRequest = {
  /** Which embed to take back [default: the latest]. */
  undo_copy?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ExportPlaylist = {
  drive: string;
  /**
   * Playlist or folder (path like `Folder/Name`, or a unique name). The whole library when
   * neither this nor `history` is given.
   */
  playlist?: string | null;
  /** A history list (name or path) instead. */
  history?: string | null;
  /** Also look for `history` among the lists archived in the vault. */
  archived?: boolean;
  /** Default: from `output`'s extension, else M3U8. */
  format?: ExportFormat | null;
  /** The file to write; with `split`, the folder to write into. */
  output: string;
  paths?: PathStyle;
  /** For a folder: one file per playlist below `output`, instead of one file with every track. */
  split?: boolean;
  /** Replace files already there (refused otherwise). */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ExportFormat = "m3u8" | "csv" | "txt";

/** How file paths are written. */
export type PathStyle =
  /**
   * Relative to the output file's folder (absolute when there is no relative path, e.g. on
   * another Windows drive letter).
   */
  | "relative"
  /** The drive's own path, `/Contents/Artist/Track.mp3`. */
  | "drive"
  /** Absolute on this computer, through the drive's mount point. */
  | "absolute";

export type DiffRequest = {
  /**
   * An export (its newest drive plugged in, else its latest snapshot), a drive, or
   * `snapshot:<id prefix>`.
   */
  left: string;
  right: string;
  /** Only this playlist, or the playlists in this folder. */
  playlist?: string | null;
};

export type DoctorRequest = {
  drive: string;
  /**
   * Also find duplicates by audio content. Only files whose size matches another track's are
   * hashed, through the drive's hash cache.
   */
  hash_audio?: boolean;
  /**
   * Also find the same recording in other files and encodings (a FLAC and an MP3 of it) by its
   * sound: every track is fingerprinted (once: the vault keeps the prints) and tracks of about
   * the same length are compared. Decoding a library's audio the first time takes a while.
   */
  by_sound?: boolean;
  /** Sections to run (all but [`Section::Audio`] when empty). */
  only?: DoctorSection[];
  /** Also run [`Section::Audio`]. */
  audio?: boolean;
  /** Also run [`Section::Analysis`]. */
  analyze?: boolean;
  /**
   * Duplicates only by file, audio, sound or Sync Manager copy: leave out tracks that only share
   * artist, title and length (they may be different edits), also from groups the others join.
   */
  sure_only?: boolean;
};

export type DoctorSection =
  | ("duplicates" | "missing" | "orphans" | "unfiled" | "drift" | "large_files" | "compatibility")
  /** What plugins' checks find on the drive (see [`crate::plugin::Plugins::run_checks`]). */
  | "checks"
  /**
   * Audio files cut short or that don't decode. Only when asked for (`audio`, or `only`
   * naming it): it reads every file's last seconds.
   */
  | "audio"
  /**
   * Stored tempos and keys an analysis of the audio disagrees with, and tracks too loud,
   * clipped or far from the library's level. Only when asked for (`analyze`, or `only` naming
   * it): from what the analyzers chosen for tempo, key and loudness kept, which the app runs on
   * the tracks not analysed before, first.
   */
  | "analysis";

export type CheckRequest = {
  /**
   * The drives going to the set (an export's name: its mounted clones, but archive and retired
   * ones); the first is the reference the others must match.
   */
  drives: string[];
  /**
   * Player models to check the drives against (`CDJ-2000NXS2`, `CDJ-3000X`...). Without any,
   * each drive is checked against the models remembered for its export, if any.
   */
  players?: string[];
  /**
   * Also open every audio file and decode its last seconds, to find files that are cut short
   * or don't decode. It reads a little of every file, so it takes a while on a big drive.
   */
  audio?: boolean;
};

export type AnalysisBenchRequest = {
  /**
   * A drive (or library) whose stored keys and tempos are scored too, and whose tracks are
   * analysed when no `audio` folder is given.
   */
  drive?: string | null;
  /**
   * Key annotations: GiantSteps Key's `annotations/key` folder (`<id>.LOFI.key` files), or the
   * GiantSteps MTG Key dataset's `annotations.txt` (its tracks with one key at confidence 2).
   */
  keys?: string | null;
  /**
   * Tempo annotations: GiantSteps Tempo's `annotations/tempo` or `annotations_v2/tempo` folder
   * (`<id>.LOFI.bpm` files).
   */
  tempos?: string | null;
  /** The datasets' audio to analyse. Without it, the drive's tracks are. */
  audio?: string | null;
};

export type HistoryArchiveRequest = {
  /** Only this export (name or id). */
  export?: string | null;
  /** Only the export this drive is linked to (every export when it isn't linked). */
  drive?: string | null;
};

export type PlayStatsRequest = {
  /**
   * An export (its newest drive plugged in, else its latest snapshot), a drive, or
   * `snapshot:<id prefix>`.
   */
  source: string;
  /**
   * Also report what was played since this snapshot (a label, `snapshot:<id prefix>` or an id
   * prefix), or since this date (`2026`, `2026-09` or `2026-09-30`: since the newest snapshot
   * of the source's export from before it).
   */
  since?: string | null;
  /** How many of the most played tracks to list (default 20). */
  limit?: number | null;
};

export type SetPlayers = {
  /** Model names (`CDJ-3000X`, `cdj-2000nxs2`...); stored as the table spells them. */
  models: string[];
  /** The export (name or id) they're for; without one, every export without models of its own. */
  export?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ClearPlayers = {
  /** The export (name or id) whose models to forget; without one, the default. */
  export?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type FormatRequest = {
  /**
   * A mounted drive (path, or an adopted drive's name or id) or a disk (`disk4`, `/dev/sdb`,
   * `PhysicalDrive2`).
   */
  drive: string;
  /** Default: FAT32, which every player reads. */
  filesystem?: Filesystem | null;
  /** Volume label. Default: the drive's locallibrary name, else its current label. */
  label?: string | null;
  /** Bytes per cluster. Default: [`Filesystem::default_cluster_size`]. */
  cluster_size?: number | null;
  /** Test the disk's real capacity first (see [`capacity`]), and stop if it is fake. */
  check_capacity?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** File systems a drive can be formatted with. */
export type Filesystem =
  /** FAT32, which every player reads, written by [`fat32`] where the system's tools can't. */
  | "fat32"
  /** exFAT, for files of 4 GB and more. */
  | "exfat"
  /** HFS+ (Mac OS Extended), not journaled. */
  | "hfsplus";

export type FormatApply = {
  drive: string;
  /** `identity` from the plan the user confirmed: the format is refused if the disk changed. */
  identity: string;
  /** Default: FAT32, which every player reads. */
  filesystem?: Filesystem | null;
  /** Volume label. Default: the drive's locallibrary name, else its current label. */
  label?: string | null;
  /** Bytes per cluster. Default: [`Filesystem::default_cluster_size`]. */
  cluster_size?: number | null;
  /** Test the disk's real capacity first (see [`capacity`]), and stop if it is fake. */
  check_capacity?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AccountFlagsRequest = {
  /** Ask the website now, however recent its last answer or failure. */
  refresh?: boolean;
};

export type AccountLoginRequest = {
  /**
   * A handle (`alice.bsky.social`), a DID, or the account's server (`https://bsky.social`).
   * Default: the handle last signed in with.
   */
  handle?: string | null;
  /**
   * The URL of another client metadata document. Default: `$LOCALLIBRARY_OAUTH_CLIENT_ID`,
   * else locallibrary's own (falling back to the development client while it isn't online).
   */
  client_id?: string | null;
  /** Sign in as the `http://localhost` development client. */
  dev_client?: boolean;
  /**
   * Keep the session in a file only you can read instead of the system keychain. Default:
   * `$LOCALLIBRARY_SESSION_STORE=file`.
   */
  session_file?: boolean | null;
  /**
   * Scopes to ask for (default: `atproto`, which identifies you, and
   * [`atmosphere::FLAGS_SCOPE`], tokens for two methods of Local Network's website).
   */
  scopes?: string[];
  /**
   * Also allow publishing: writing and deleting the My Settings, profile, set, recording, Picks,
   * shared playlist and lock records in the account ([`atmosphere::PUBLISH_SCOPES`]),
   * uploading recordings ([`atmosphere::UPLOAD_SCOPE`]), keeping
   * the personal space and sharing sets with managers, and nothing else.
   */
  publish?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AccountLoginFinish = {
  id: string;
  /** How long to wait for the browser (default 300). */
  timeout_secs?: number | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AccountLoginPaste = {
  id: string;
  /** The address the browser ended up on after approving. */
  url: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AccountLoginCancel = {
  id: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type TealPlaysRequest = {
  on: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type TealListen = {
  /** The track, as a set keeps one. */
  track: SetEntry;
  /** When it started playing. */
  started: string;
  /** How long it played, in seconds. */
  listened_secs: number;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * One track of a set, kept as it was when it went in, so the set outlives library changes and
 * reads without the drive.
 */
export type SetEntry = {
  title: string;
  artist: string;
  /**
   * What tells this version apart from others of the same title (`Extended Mix`), as the
   * library's mix name has it.
   */
  mix_name?: string;
  album?: string;
  label?: string;
  genre?: string;
  isrc?: string;
  /** As the library has it (note name, Camelot or Open Key). */
  key?: string;
  /** 0 when unknown. */
  bpm?: number;
  year?: number;
  duration_secs?: number;
  /** The audio file's path in the library (`/Contents/...`), to find the track again. */
  file?: string | null;
  /** Seconds from the start of the set (from a recording or a timed log). */
  start_seconds?: number | null;
  /**
   * MusicBrainz IDs from the audio file's tags, else from what the analyzers chosen for their
   * roles worked out for it, read from a mounted drive when the set is made, edited or published.
   */
  musicbrainz?: MusicBrainzIds;
  /** Published without naming it: only its place in the set. */
  unnamed?: boolean;
  origin: EntryOrigin;
  /** The session that logged it. */
  session?: string | null;
};

/**
 * MusicBrainz IDs, as MusicBrainz Picard tags them: `MUSICBRAINZ_TRACKID` (ID3's `UFID`) is the
 * recording, `MUSICBRAINZ_ALBUMID` the release, `MUSICBRAINZ_ARTISTID` each credited artist. An
 * analyzer answers them as the roles `recording`, `release` and `artists`.
 */
export type MusicBrainzIds = {
  recording?: string | null;
  release?: string | null;
  /** In the credit's order. */
  artists?: string[];
};

/** Where a set's track came from. */
export type EntryOrigin =
  /** A session logged it. */
  | "session"
  /** It was heard in the recording. */
  | "recording"
  /** The DJ added it. */
  | "added";

export type ClientMetadataRequest = {
  /**
   * Where the document will be hosted (an https:// URL; default: locallibrary's own,
   * [`atmosphere::CLIENT_ID`]).
   */
  client_id?: string;
  /** Scopes to allow besides `atproto` and the publish scopes, which every document allows. */
  scopes?: string[];
};

export type ProfileRequest = {
  /**
   * Drives to read. Default: the mounted rekordbox drives in the vault's registry, so a drive
   * someone else plugged in doesn't count as the DJ's; every mounted rekordbox drive when the
   * registry is empty.
   */
  drives?: string[];
  /** Leave the vault out (its sets, archived history lists and exports). */
  no_vault?: boolean;
  /**
   * Only these vault exports (names or ids). Default: the exports the named drives are
   * linked to, or every export.
   */
  exports?: string[];
  /**
   * Only sets played from this day: `2026`, `2026-09` or `2026-09-30`. Without declared sets,
   * sessions first archived from it.
   */
  since?: string | null;
  /** Only sets played up to this day (same forms). */
  until?: string | null;
  /** Without declared sets: sessions with fewer tracks don't count (default 5). */
  min_set_tracks?: number | null;
  /** Entries in ranked lists (default 10). */
  top?: number | null;
  /** Skip analysis files: no phrase mood or cue statistics, but much faster. */
  no_analysis?: boolean;
  /**
   * Leave out rekordbox's collection on this computer (`master.db`). It's read only when no
   * drive or export is named: then it's the collection the profile describes, as rekordbox
   * shows it now, rather than the copies on drives and in the vault.
   */
  no_collection?: boolean;
};

/** Changes to [`ProfilePrefs`], applied in field order after `reset`. */
export type PrefsUpdate = {
  /** Start again from the defaults. */
  reset?: boolean;
  /** Publish exactly these sections. */
  sections?: ProfileSection[] | null;
  include?: ProfileSection[];
  exclude?: ProfileSection[];
  /** Go back to the default sections. */
  default_sections?: boolean;
  precision?: Precision | null;
  pin?: string[];
  unpin?: string[];
  hide?: string[];
  unhide?: string[];
  hide_artist?: string[];
  unhide_artist?: string[];
  alias?: { [key: string]: string };
  unalias?: string[];
  /** Collaborations to keep as one act whoever is credited alone. */
  together?: string[];
  /** Collaborations to split into their acts whoever is credited alone. */
  apart?: string[];
  /** Collaborations to split as the rule says again. */
  unsplit?: string[];
  /** The DJ's own headline (empty: back to the generated one). */
  headline?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ProfileSection = "summary" | "sets" | "tempo" | "arc" | "mixing" | "keys" | "energy" | "genres" | "labels" | "artists" | "era" | "signature" | "prep" | "library" | "players" | "style";

export type Precision =
  | "exact"
  /** Counts as "at least" round numbers, shares to 5%, BPM to whole numbers. */
  | "rounded";

export type SetPublishRequest = {
  /** The set: its id (or a prefix of 4 or more characters), title or day, or `last`. */
  set: string;
  /**
   * Positions (from 1) of tracks to publish without naming them. Tracks the set marks unnamed
   * and tracks the profile hides (`profile hide`) are never named either.
   */
  hide?: number[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PlaylistPublishRequest = {
  drive: string;
  /**
   * The whole library, as exports have it: on a drive with both databases, with the tracks,
   * playlists and history only OneLibrary holds added. Those tracks' ids have the top bit set
   * (2^31 and up); edits refuse them.
   */
  combined?: boolean;
  /** The playlist (path like Folder/Name, or a unique name). */
  playlist: string;
  /** Publish its tracks as your Picks (replacing the ones published) instead of sharing it. */
  picks?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PlaylistUnpublishRequest = {
  /** The drive or library the playlist is in. Not with `picks`, nor with an at:// URI. */
  drive?: string | null;
  /**
   * The playlist (path like Folder/Name, or a unique name), or the at:// URI it was published
   * at, for one no longer in the library. Not with `picks`.
   */
  playlist?: string | null;
  /** Take down your Picks instead. */
  picks?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ImportPublishedSettings = {
  /** Whose My Settings: a handle or DID. Default: the signed-in account's. */
  from?: string | null;
  /**
   * Replace the settings profile's whole base with theirs, so settings they didn't publish
   * become unset. Default: add theirs to the base, over the values it has for them.
   */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetsQuery = {
  /** Only sets at a venue whose name contains this (ignoring case). */
  venue?: string | null;
  /** Only sets of this kind (ignoring case). */
  kind?: string | null;
  /** Only sets played on or after this day (`2026`, `2026-09` or `2026-09-30`). */
  since?: string | null;
  /** Only sets played on or before this day (`2026` is the whole year). */
  until?: string | null;
};

export type SetRef = {
  /** The set: `last`, an id prefix of 4 or more, a title, or a day. */
  set?: string | null;
  /** Without `set`: the latest set at the venue whose name contains this (ignoring case). */
  venue?: string | null;
};

/** A set's details. Left out, a field stays as it is; empty (`""`), it's cleared. */
export type NewSet = {
  title?: string | null;
  /** The day it was played, `2026-10-03`. */
  date?: string | null;
  /** `club`, `festival`, `radio`, `livestream`, `studio`, or another word. */
  kind?: string | null;
  venue?: string | null;
  city?: string | null;
  /** ISO 3166 code, `GB`. */
  country?: string | null;
  /** The `at://` URI of the event's `community.lexicon.calendar.event` record. */
  event?: string | null;
  /**
   * Who they played with: names, or `NAME=did:...` for someone with an Atmosphere account, who
   * confirms the credit from it (a DID alone is refused). Replaces the list; empty clears it.
   */
  with?: string[] | null;
  /**
   * Where people can listen to it (`https://...`), at most 10. Replaces the list, the links
   * destinations published included (one given again keeps its name); empty clears it.
   */
  links?: string[] | null;
  /** Private notes, never published. */
  notes?: string | null;
  /** Sessions to build it from, in play order (ids, or any unique prefix of 4 or more). */
  sessions?: string[];
  /**
   * A recording of the set: identified against `drive`'s library, its report kept in the
   * vault. Its tracklist beats the sessions'.
   */
  recording?: string | null;
  /** Or a report kept in the vault already (`mix.reports.list`). */
  report?: string | null;
  /**
   * The drive whose library a recording is matched against (default: the only mounted
   * rekordbox drive, or the newest drive of the one export plugged in).
   */
  drive?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * Changes to a set. Tracklist positions start at 1 and all name the tracklist as it was before
 * the edit: a track moved up lands just before the track that was at `to`, one moved down just
 * after it; an insert lands just before the track that was at `at` (one past the last appends).
 * Added sessions' tracks go at the end (or, when the set has a recording, are only checked
 * against it). Attaching a recording rebuilds the tracklist from it, so it can't come with
 * changes by position.
 */
export type EditSet = {
  /** The set: `last`, an id prefix of 4 or more, a title, or a day. */
  set: string;
  title?: string | null;
  /** The day it was played, `2026-10-03`. */
  date?: string | null;
  /** `club`, `festival`, `radio`, `livestream`, `studio`, or another word. */
  kind?: string | null;
  venue?: string | null;
  city?: string | null;
  /** ISO 3166 code, `GB`. */
  country?: string | null;
  /** The `at://` URI of the event's `community.lexicon.calendar.event` record. */
  event?: string | null;
  /**
   * Who they played with: names, or `NAME=did:...` for someone with an Atmosphere account, who
   * confirms the credit from it (a DID alone is refused). Replaces the list; empty clears it.
   */
  with?: string[] | null;
  /**
   * Where people can listen to it (`https://...`), at most 10. Replaces the list, the links
   * destinations published included (one given again keeps its name); empty clears it.
   */
  links?: string[] | null;
  /** Private notes, never published. */
  notes?: string | null;
  /** Positions to drop. */
  drop?: number[];
  moves?: Move[];
  insert?: Insert[];
  /** Sessions whose tracks to add. */
  add_sessions?: string[];
  /** A recording to attach (identified against `drive`'s library), or a kept report. */
  recording?: string | null;
  report?: string | null;
  /**
   * The drive inserted tracks are looked up on and a recording is matched against (default:
   * the only mounted rekordbox drive, or the newest drive of the one export plugged in).
   */
  drive?: string | null;
  /** Positions to publish without naming the track. */
  unnamed?: number[];
  /** Positions to name again. */
  named?: number[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type Move = {
  from: number;
  to: number;
};

export type Insert = {
  at: number;
  /**
   * A search for one of the drive's tracks (`Artist - Title`, part of it, or a path), else
   * the track as typed: `Artist - Title`.
   */
  track: string;
};

export type SetExport = {
  set: string;
  format: SetFormat;
  /**
   * For `m3u8`: the drive the tracks are on (default: the only mounted rekordbox drive, or the
   * newest drive of the one export plugged in).
   */
  drive?: string | null;
  /**
   * Write it to this file (otherwise it's answered as `text`). An M3U8's paths are relative
   * to it.
   */
  output?: string | null;
  /** Replace a file already at `output` (refused otherwise). */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** How a set is written out. */
export type SetFormat =
  /** `01. Artist - Title`. */
  | "text"
  /** Mixcloud's tracklist paste: `Artist - Title - 00:04:12`, with its rules checked. */
  | "mixcloud"
  /** A CUE sheet for the recording. */
  | "cue"
  /** Chapters for a YouTube description: `04:12 Artist - Title`. */
  | "youtube"
  /**
   * For 1001Tracklists: `[0:04:12] Artist - Title`. Unconfirmed: their site documents no
   * paste format, so this is the cue-time style tracklists are usually written in.
   */
  | "1001"
  /** Podcasting 2.0 JSON chapters, for podcast apps: a chapter for each track with a start time. */
  | "chapters"
  /** `#,Start,Artist,Title,Album,Label,Genre,BPM,Key,ISRC,Year,Unnamed`. */
  | "csv"
  /** A playlist of the tracks on a drive. */
  | "m3u8";

export type TrackPlaysQuery = {
  /** Part of `Artist - Title` (ignoring case), or a drive path (`/Contents/...`). */
  track: string;
};

export type SetPlaylist = {
  set: string;
  drive: string;
  /** The playlist's path (default: `Sets/<date> <title or venue>`). */
  name?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SuggestSets = {
  /**
   * Only this drive's sessions and those of its export in the vault. Default: every mounted
   * rekordbox drive's and the whole vault's.
   */
  drive?: string | null;
};

export type SessionsRequest = {
  /**
   * Only this drive's sessions and those of its export in the vault. Default: every mounted
   * rekordbox drive's and the whole vault's.
   */
  drive?: string | null;
  /** Only the sessions in no set that weren't dismissed (`sessions.dismiss`). */
  unassigned?: boolean;
};

export type DismissSessions = {
  /** Ids (any unique prefix of 4 or more characters) or list names. */
  sessions: string[];
  /** Take the dismissal back. */
  undo?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ImportSessionLog = {
  /** A Beat Link Trigger Playlist Writer CSV. */
  file: string;
  /**
   * The drive whose library the log's tracks are looked up in. Default: the only mounted
   * rekordbox drive, or the newest drive of the one export plugged in (with none, the log is
   * kept as it is).
   */
  drive?: string | null;
  /** Default: the file's name. */
  name?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type IndexMixLibrary = {
  /** Default: the only mounted rekordbox drive, or the newest drive of the one export plugged in. */
  drive?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * `mix.identify`'s request ([`super::mix_identify_cached`]): the mix, and what to answer with
 * its report.
 */
export type IdentifyMixRequest = {
  /** Audio file or Audacity project (`.aup3`/`.aup4`). */
  mix: string;
  drive?: string | null;
  /** Playback speeds to search, as a fraction: 0.16 is ±16%. */
  tempo_range?: number | null;
  /**
   * The mix's cover, an image file, for its report and export (instead of one embedded in
   * the recording). Checked before identifying.
   */
  cover?: string | null;
  /**
   * Also each play's overview waveform, hot cues and phrases (`extras`), for following
   * along without asking for every track's analysis.
   */
  extras?: boolean;
  /**
   * Keep the report in the vault's reports folder (`saved` is its id; see
   * [`mix_reports_list`]).
   */
  save?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ExportMix = {
  /** Audio file or Audacity project (`.aup3`/`.aup4`). */
  mix: string;
  drive?: string | null;
  /** Playback speeds to search, as a fraction: 0.16 is ±16%. */
  tempo_range?: number | null;
  /**
   * The mix's cover, an image file, for its report and export (instead of one embedded in
   * the recording). Checked before identifying.
   */
  cover?: string | null;
  /** Also write the document to this file. */
  output?: string | null;
  /** Replace a file already at `output` (refused otherwise). */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ReportRef = {
  /** The report's id (`mix.reports.list`). */
  id: string;
  /**
   * Also each play's waveform, hot cues and phrases, from the drive the mix was matched
   * against when it's mounted.
   */
  extras?: boolean;
};

export type ReportHtml = {
  /** The report's id (`mix.reports.list`). */
  id: string;
  /** Also answer the page itself (otherwise just where it is). */
  inline?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type FleetRequest = {
  /** Include drives that aren't mounted. */
  all?: boolean;
  /** Include retired drives. */
  retired?: boolean;
};

export type RenameDrive = {
  drive: string;
  name: string;
  /** Also change the volume label. */
  label?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetRole = {
  drive: string;
  /** `primary`, `backup`, `set` or `archive`; `None` clears it. */
  role?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RetireDrive = {
  drive: string;
  undo?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AdoptAs = {
  drive: string;
  /** The registered drive whose identity it takes. */
  known: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type Reidentify = {
  drive: string;
  name?: string | null;
  /**
   * Give it a new identity though nothing shows it's a copy (no other drive mounted has its
   * identity, and it's on the disk recorded with it).
   */
  force?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type EjectDrives = {
  /** Drives, or an export's name for its mounted clones (but archive and retired ones). */
  drives: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type VerifyRequest = {
  drive: string;
  /** Compare with this snapshot (id prefix) [default: the snapshot of the drive's state]. */
  snapshot?: string | null;
  /** Other mounted drives that may hold good copies. */
  against?: string[];
};

export type RepairRequest = {
  drive: string;
  /** The problems a [`drive_verify`] found (each is checked again before anything is written). */
  problems: FileProblem[];
  against?: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type FileProblem = {
  path: string;
  class: FileClass;
  size: number;
  expected?: Hash | null;
  actual?: Hash | null;
  reference?: ReferenceKind | null;
  /**
   * The modification time the good copy had (restored on repair, so syncs and caches see the
   * file they knew).
   */
  mtime?: UnixSeconds | null;
  /** Why it couldn't be read. */
  error?: string | null;
  /** `None`: no known-good copy is available. */
  repair?: RepairSource | null;
};

/** What a managed file is, which decides how it is synced. */
export type FileClass =
  /** `PIONEER/rekordbox/*`: export.pdb, exportExt.pdb, exportLibrary.db and its WAL. */
  | "database"
  /** `PIONEER/USBANLZ/**`: beat grids, cues, waveforms. */
  | "analysis"
  /** `PIONEER/Artwork/**`: cover art thumbnails. */
  | "artwork"
  /** `Contents/**` and any other file referenced by the database. */
  | "audio"
  /**
   * `PIONEER/*SETTING*.DAT`: player/mixer "My Settings". Managed by the settings profile,
   * never by library sync, so per-drive deviations survive.
   */
  | "settings"
  /**
   * `PIONEER/DeviceLibBackup/**`: rekordbox's per-device identity. Never copied between
   * drives, otherwise rekordbox would mistake one drive for another.
   */
  | "device_identity"
  /**
   * `exportLibrary.db-shm`: SQLite's shared-memory index, rebuilt from the WAL when the
   * database is opened. Never copied or fingerprinted (opening the database rewrites it);
   * deleted whenever the database or its WAL is replaced.
   */
  | "transient"
  /**
   * `PIONEER/extracted/**`: per-drive data rekordbox writes when it first sets a drive up
   * (`gcred.dat`, which looks like an account credential). Never copied between drives or into
   * the vault, never deleted.
   */
  | "private"
  /**
   * What players keep for themselves on a drive (`PIONEER/LOG`, `CDJ`, `MPJ` and `TRASHBOX`,
   * and the track filter `PIONEER/rekordbox/RBFLTR.DAT`) and rekordbox's records of the
   * playlists it syncs to the drive (`playlists3*.sync`). It belongs to the drive, like
   * rekordbox's device identity: never copied, deleted or counted in the library's fingerprint.
   */
  | "drive_state"
  /** Anything else under `PIONEER/` (e.g. `djprofile.nxs`). */
  | "other";

/** Where a file's expected content came from. */
export type ReferenceKind =
  /** A snapshot of exactly this export state. */
  | "snapshot"
  /** The drive's hash cache. */
  | "cache"
  /** An older snapshot holding the same version of the file. */
  | "history";

/** A file's modification time in whole seconds since 1970-01-01 UTC. */
export type UnixSeconds = number;

/** Where a damaged or missing file can be rewritten from. */
export type RepairSource =
  | {
    from: "vault";
  }
  | {
    from: "drive";
    name: string;
    root: string;
  }
  /** The copy of the vault at a plugin's destination, from which it's fetched into the vault. */
  | {
    from: "destination";
    plugin: string;
    destination: string;
  };

export type FsCheckRequest = {
  drive: string;
  repair?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetContact = {
  drive: string;
  contact: string;
  /** Also add a top-level playlist named after it (shown first on the player). */
  playlist?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetPlayerIdentity = {
  drive: string;
  name?: string | null;
  /** rekordbox's background colour code, 0 (none) to 8. */
  colour?: number | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type TidyRequest = {
  drive: string;
  /** Also delete what's in `.Trashes` / `$RECYCLE.BIN` (for good). */
  empty_trash?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type CollectRecordings = {
  drive: string;
  /** Folder to copy into; a subfolder named after the drive is created. */
  to: string;
  /** Only these recordings (paths as [`list`] gives them) [default: all]. */
  only?: string[];
  tracklist?: Tracklist;
  /** Delete each recording from the drive once its copy is verified. */
  delete?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** Which history list becomes a recording's tracklist. */
export type Tracklist =
  | "none"
  /** The newest history list, for the newest recording. */
  | "latest"
  /** This history list (by name), for every recording copied. */
  | {
    named: string;
  };

export type FirmwareRequest = {
  drive: string;
  file: string;
  /** Remove other update files from the drive's root. */
  replace?: boolean;
  /** Copy it even if a check fails. */
  force?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ProvisionRequest = {
  /** The new drive: a mounted volume, or (with `format`) a disk such as `disk4`. */
  target: string;
  /** A drive to copy the export from [default: push the export's latest snapshot]. */
  like?: string | null;
  /**
   * The export to push (without `like`) [default: the one export plugged in, else the only one
   * in the vault].
   */
  export?: string | null;
  /** locallibrary name for the new drive. */
  name?: string | null;
  /** Erase and format it first. */
  format?: boolean;
  /** Default: FAT32, which every player reads. */
  filesystem?: Filesystem | null;
  /** Volume label. Default: the drive's locallibrary name, else its current label. */
  label?: string | null;
  /** Bytes per cluster. Default: [`Filesystem::default_cluster_size`]. */
  cluster_size?: number | null;
  /** Test the disk's real capacity first (see [`capacity`]), and stop if it is fake. */
  check_capacity?: boolean;
  role?: string | null;
  /** Device Name and colour players show. */
  player_name?: string | null;
  player_colour?: number | null;
  /** Write the settings profile [default: yes]. */
  settings?: boolean;
  /** Read everything back afterwards [default: yes]. */
  verify?: boolean;
  eject?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** [`provision_apply`] with a request (rather than a plan id). */
export type ProvisionApply = {
  /** The new drive: a mounted volume, or (with `format`) a disk such as `disk4`. */
  target: string;
  /** A drive to copy the export from [default: push the export's latest snapshot]. */
  like?: string | null;
  /**
   * The export to push (without `like`) [default: the one export plugged in, else the only one
   * in the vault].
   */
  export?: string | null;
  /** locallibrary name for the new drive. */
  name?: string | null;
  /** Erase and format it first. */
  format?: boolean;
  /** Default: FAT32, which every player reads. */
  filesystem?: Filesystem | null;
  /** Volume label. Default: the drive's locallibrary name, else its current label. */
  label?: string | null;
  /** Bytes per cluster. Default: [`Filesystem::default_cluster_size`]. */
  cluster_size?: number | null;
  /** Test the disk's real capacity first (see [`capacity`]), and stop if it is fake. */
  check_capacity?: boolean;
  role?: string | null;
  /** Device Name and colour players show. */
  player_name?: string | null;
  player_colour?: number | null;
  /** Write the settings profile [default: yes]. */
  settings?: boolean;
  /** Read everything back afterwards [default: yes]. */
  verify?: boolean;
  eject?: boolean;
  /** The plan's `format.identity`, when formatting: the disk the user confirmed. */
  format_identity?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** After rekordbox exported to a drive: put back what the export replaced, then save it. */
export type RefreshRequest = {
  /** The drive rekordbox exported to [default: see [`refresh_drive`]]. */
  drive?: string | null;
  /**
   * Steps to leave out (`clean`, `replay`, `smart`, `player`, `settings`, `operations`, `pull`,
   * `sync`).
   */
  skip?: StepKind[];
  /** Then copy the drive onto the other mounted drives of its export, when it's the newest. */
  sync?: boolean;
  /**
   * Plugins' operations to run on the drive after the steps that put it right, in this order,
   * before it's saved.
   */
  operations?: OperationStep[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** A step of a job. */
export type StepKind =
  /** Remove rekordbox's demo samples (`clean`). */
  | "clean"
  /** Make the recorded edits again (`edits replay`). */
  | "replay"
  /** Fill the rule-based playlists (`smart apply`). */
  | "smart"
  /** Put back the Device Name and colour players show (`drive player`). */
  | "player"
  /** Write My Settings (`settings apply`). */
  | "settings"
  /** Run plugins' operations (`locallibrary PLUGIN OPERATION`). */
  | "operations"
  /** Save drives in the vault (`pull`). */
  | "pull"
  /** Copy the newest export onto the other drives (`sync`). */
  | "sync"
  /** Check the drives for the players (`check`). */
  | "check"
  /** Eject the drives (`eject`). */
  | "eject";

/** A plugin's operation a job runs. */
export type OperationStep = {
  /** `<plugin>.<operation>`, as `plugins.describe` lists them. */
  operation: string;
  /**
   * As the operation's `params` schema says; `null` is none. One filled from the selection
   * that isn't given is the drive refreshed, if that's what it takes.
   */
  params?: unknown;
};

/** Getting drives ready for a set. */
export type SetJobRequest = {
  /**
   * The drives you're taking, or an export's name for its mounted clones [default: the mounted
   * drives of one export, see [`drive_group`]].
   */
  drives?: string[];
  /** The export whose mounted drives to take, when `drives` is empty. */
  export?: string | null;
  /** Player models to check against [default: the ones remembered, see `players set`]. */
  players?: string[];
  /** Also decode the end of every audio file (slow). */
  audio?: boolean;
  /** Eject the drives once everything passed [default: yes]. */
  eject?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** Which `master.db` to read, and how. */
export type CollectionDiffRequest = {
  /** Default: `$LOCALLIBRARY_MASTERDB`, else rekordbox's own (see [`masterdb::default_path`]). */
  db?: string | null;
  /**
   * SQLCipher passphrase. Default: `$LOCALLIBRARY_MASTERDB_KEY`, else the one every rekordbox
   * 6/7 installation uses.
   */
  key?: string | null;
  drive: string;
  /** Only this playlist, or the playlists in this folder (and no track-level changes). */
  playlist?: string | null;
};

/** Which `master.db` to read, and how. */
export type CollectionExportRequest = {
  /** Default: `$LOCALLIBRARY_MASTERDB`, else rekordbox's own (see [`masterdb::default_path`]). */
  db?: string | null;
  /**
   * SQLCipher passphrase. Default: `$LOCALLIBRARY_MASTERDB_KEY`, else the one every rekordbox
   * 6/7 installation uses.
   */
  key?: string | null;
  /** The drive or folder to export to. */
  drive: string;
  /**
   * Playlists or folders (paths) to export, with the tracks they use. Empty: every track and
   * playlist, or the selection the target was last exported with.
   */
  playlists?: string[];
  /** Export every track and playlist, whatever the target was exported with last. */
  all?: boolean;
  /**
   * Replace a library the target holds that wasn't exported from the collection, or the
   * files on a target with no library.
   */
  replace?: boolean;
  /** Write to an archive or retired drive (see [`crate::fleet::check_target`]). */
  overwrite_archive?: boolean;
  /**
   * Export these tracks as one playlist instead of the collection's playlists (a queue
   * arranged in the player). Not with `playlists` or `all`.
   */
  queue?: QueueExport | null;
};

/**
 * Tracks of the collection to export as one playlist of their own, in their order: a queue
 * arranged in the player, which the collection has no playlist for.
 */
export type QueueExport = {
  /** The playlist's path on the target, like `Sets/2026-11-27`: the folders above it are made. */
  playlist: string;
  /** The collection's track ids, in playlist order (a track queued twice is listed once). */
  tracks: number[];
};

export type BeginSignIn = {
  /** The account type (`google`). */
  type: string;
  /** The account plugin to sign in through [default: the only one providing the type]. */
  with?: string | null;
  /**
   * The plugin it's for, given access to it: to the scopes it needs, and those of `scopes` it
   * can do without.
   */
  for?: string | null;
  /**
   * An account the vault keeps, or one signed out that plugins had access to, by subject, to
   * sign in to again (asking for more scopes, say).
   */
  account?: string | null;
  /** The type's scopes to ask for besides, by name. */
  scopes?: string[];
  /**
   * What signing in does with the access plugins had to the account before it was signed out:
   * `restore` gives it all back, `reset` forgets it. Without, Automatically Restore Access
   * decides, else it stays off and the answer's `remembered` lists it, for
   * `accounts.access.restore`.
   */
  restore?: Restoring | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * What signing in to an account does with the access plugins had to it before it was signed
 * out.
 */
export type Restoring =
  /** Every plugin gets its access back, as it was. */
  | "restore"
  /** No plugin does, and what was remembered is forgotten. */
  | "reset";

export type FinishSignIn = {
  /** What its `sign_in.begin` answered. */
  id: string;
  /** How long to wait for the browser (default 300, an hour at most). */
  timeout_secs?: number | null;
  /**
   * For a sign-in with keys, which finishes at once: each key its `sign_in.begin` listed, by
   * name, as the user entered it. The host keeps them in the keychain and never answers them;
   * pass them straight from the user's input, nowhere else.
   */
  keys?: { [key: string]: string } | null;
  /** With `keys`, when its `sign_in.begin` answered `named`: what the user calls the account. */
  name?: string | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PasteSignIn = {
  id: string;
  /** The address the browser ended up on after approving. */
  url: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type CancelSignIn = {
  id: string;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SignOut = {
  account: AccountId;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** An account kept in a vault: the account plugin that signed it in, and its subject there. */
export type AccountId = {
  plugin: string;
  subject: string;
};

export type ListAccesses = {
  /** Only this plugin's. */
  plugin?: string | null;
};

export type GiveAccess = {
  /** The plugin's id. */
  plugin: string;
  account: AccountId;
  /** Scopes of the account's type it can do without to give it besides those it needs, by name. */
  scopes?: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AccessRef = {
  /** The plugin's id. */
  plugin: string;
  account: AccountId;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RestoreAccess = {
  account: AccountId;
  /**
   * The plugins to give their access back, with the scopes each gets: those left out are
   * forgotten, and none resets it. Without, every plugin gets its access back as it was.
   */
  plugins?: Chosen[] | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** One plugin's access chosen to be restored, with the scopes (by name) it gets back. */
export type Chosen = {
  plugin: string;
  /** The account type's scopes, by name: those the plugin needs are given whatever's chosen. */
  scopes?: string[];
};

export type RestoreAutomatically = {
  /** Only this account [default: every account without a setting of its own]. */
  account?: AccountId | null;
  on: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PluginRef = {
  /** The plugin's id. */
  plugin: string;
};

export type SetPluginSetting = {
  plugin: string;
  key: string;
  /**
   * Of the setting's type (a secret's, text: kept in the system's keychain and never
   * answered; a service's switch, `services.<name>`, true or false); `null` (or left out)
   * puts it back to its default, or forgets a secret.
   */
  value?: unknown;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** What to write to a drive's tracks' analysis files, from what analyzers kept. */
export type ApplyAnalysis = {
  /**
   * The plugin to write from, named with its analyzer [default: each part from the analyzer
   * chosen for it alone (`plugin roles`), else the first with one for a track].
   */
  plugin?: string | null;
  /** Its analyzer, named with the plugin. */
  analyzer?: string | null;
  /** The export or drive whose tracks to write to. */
  drive: string;
  /** What to write, which the analyzer must work out: `grid`, `phrases`, `waveform`. */
  parts: AnalysisPart[];
  /** Only these tracks, by id [default: every one]. */
  tracks?: number[] | null;
  /** Also over what a track's analysis files have: without it, only where they have none. */
  overwrite?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** A part of a track's analysis an analyzer can work out. */
export type AnalysisPart =
  /** The beat grid (a `beats` field). */
  | "grid"
  /** The phrases (a `phrases` field). */
  | "phrases"
  /** The waveform (a `waveform` field). */
  | "waveform";

export type RunPluginCommand = {
  plugin: string;
  command: string;
  /** As the command's `params` schema says (`plugins.describe`). */
  params?: unknown;
  context?: PluginContext;
};

/** Where the user is, for a plugin's command or operation. */
export type PluginContext = {
  /** An export's name, or a drive's mount path, name or id prefix. An operation needs one. */
  drive?: string | null;
  /** The playlist they're on, as `playlists.tree` names it. */
  playlist?: string | null;
  /** The tracks they chose, by id. */
  tracks?: number[];
  /** The set they're on, by id (`sets.list`). */
  set?: string | null;
};

export type CopyTo = {
  /** `<plugin>:<destination>`: one of a plugin's vault destinations. */
  destination: string;
  /** Copy over a copy that has snapshots the vault doesn't, or that's another vault's. */
  force?: boolean;
  /** Say what would be copied, and copy nothing. */
  dry_run?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RestoreFrom = {
  destination: string;
  /** Exports to bring back, by name or id. Empty: all of them. */
  exports?: string[];
  /** Say what would be fetched, and fetch nothing. */
  dry_run?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type VerifyFrom = {
  /** Whose good copies the files the vault and the drives lack are offered from. */
  destination: string;
  drive: string;
  /** Compare with this snapshot (id prefix) [default: the snapshot of the drive's state]. */
  snapshot?: string | null;
  /** Other mounted drives that may hold good copies. */
  against?: string[];
};

export type RepairFrom = {
  /** Whose good copies are fetched into the vault first. */
  destination: string;
  drive: string;
  /** The problems a [`drive_verify`] found (each is checked again before anything is written). */
  problems: FileProblem[];
  against?: string[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PublishSetAt = {
  /** `<plugin>:<destination>`: one of a plugin's set destinations. */
  destination: string;
  /** The set: its id (or the start of it), title or day, or `last`. */
  set: string;
  /**
   * Positions (from 1) of tracks to publish without naming them. Tracks the set marks unnamed
   * and tracks the profile hides (`profile hide`) are never named either.
   */
  hide?: number[];
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PlanPluginOp = {
  plugin: string;
  operation: string;
  /** As the operation's `params` schema says (`plugins.describe`). */
  params?: unknown;
  context: PluginContext;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type RenderPluginPanel = {
  plugin: string;
  /** One of the plugin's panels (`plugins.describe`). */
  panel: string;
  /** An export's name, or a drive's mount path, name or id prefix. */
  drive: string;
  /** The track, by id. */
  track: number;
};

export type PlanPluginExport = {
  plugin: string;
  /** The exporter's format. */
  exporter: string;
  /**
   * The export or drive to export, or (for a set's or a mix's exporter) whose tracks to give
   * it.
   */
  drive?: string;
  /** Only these playlists (and folders), by path; every one when empty. */
  playlists?: string[];
  /** History lists to put in, by name. */
  history?: string[];
  /** A set's exporter's set: its id, title or day, or `last` (as `sets.get` takes it). */
  set?: string | null;
  /** A mix's exporter's mix: the id of its report in the vault (`mix.reports.list`). */
  mix?: string | null;
  /**
   * The file, or folder, to write (absolute), on this computer: never on a drive or in the
   * vault.
   */
  output: string;
  /** As the exporter's `options` schema says (`plugins.describe`). */
  options?: unknown;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type PlanPluginImport = {
  plugin: string;
  /** The importer's format. */
  importer: string;
  /** The file to read (absolute), on this computer. */
  file: string;
  /** The export or drive whose tracks it's about. */
  drive: string;
  /** As the importer's `options` schema says (`plugins.describe`). */
  options?: unknown;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type AnalyzeWithPlugin = {
  plugin: string;
  analyzer: string;
  /** The export or drive whose tracks to analyse. */
  drive: string;
  /** Only these tracks, by id [default: every one]. */
  tracks?: number[] | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** What to write to a drive's tracks, from what one analyzer kept. */
export type ApplyFields = {
  plugin: string;
  analyzer: string;
  /** The export or drive whose tracks to write to. */
  drive: string;
  /** The roles to write, which the analyzer must have: `key`, `bpm` (what a track has of them). */
  fields: FieldRole[];
  /** Only these tracks, by id [default: every one]. */
  tracks?: number[] | null;
  /** Also over a key or BPM the track has: without it, only where it has none. */
  overwrite?: boolean;
  /**
   * Leave out a value the analyzer is less sure of than this, 0 to 1 (its `key_confidence` or
   * `bpm_confidence`), and one it doesn't say how sure it is of.
   */
  min_confidence?: number | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * What a field is to locallibrary, whichever plugin works it out: the host reads a role's value
 * (doctor's tempos, keys and levels, the check before a set, ordering a set, writing keys and
 * BPMs to tracks, a published set's MusicBrainz IDs) from the analyzer chosen for it. A closed
 * list, each with one type.
 */
export type FieldRole =
  /** A Camelot code (`8A`): a string. */
  | "key"
  /** Beats per minute: a number. */
  | "bpm"
  /** How sure the analyzer is of its key, 0 to 1: a number. */
  | "key_confidence"
  /** How sure it is of its tempo, 0 to 1: a number. */
  | "bpm_confidence"
  /** Integrated loudness in LUFS: a number. */
  | "loudness"
  /** True peak in dBTP: a number. */
  | "true_peak"
  /** Runs of samples at full scale: an integer. */
  | "clipped_runs"
  /** Equal values are the same recording: a string. */
  | "identity"
  /**
   * The MusicBrainz recording's ID, a bare lowercase UUID
   * (`8dfae998-efd4-4ebe-a482-1523ff687362`): a string.
   */
  | "recording"
  /** The MusicBrainz release's ID, a bare lowercase UUID: a string. */
  | "release"
  /**
   * The MusicBrainz IDs of the artists the track credits, a bare lowercase UUID for each name
   * loclib-model's `artist_credits` splits its artist into, in that order: a list of strings.
   */
  | "artists"
  /**
   * The ISRC the MusicBrainz IDs were looked up by, as loclib-model's `isrc` spells it (null:
   * the track had none): a string. The host takes them only for a track with that ISRC.
   */
  | "isrc"
  /**
   * The names its artists' IDs go with, as loclib-model's `artist_credits` split the artist it
   * worked from: a list of strings. The host takes them only for a track credited the same.
   */
  | "credits";

/** A change to a check's settings. */
export type SetCheck = {
  plugin: string;
  /** The check's name. */
  check: string;
  /** Run it, or not; left out, as it is. */
  on?: boolean | null;
  /**
   * For a guard: keep a plan it finds a warning or a problem about from being applied, or not;
   * left out, as it is.
   */
  blocking?: boolean | null;
  /** Put both back to their defaults first. */
  reset?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type SetTimeout = {
  /**
   * How long a check has to answer, in seconds (0.001 to 3600), before it's
   * stopped (a warning says so); `null` (or left out) puts it back to its default.
   */
  timeout?: number | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** What to find, and for which tracks. */
export type Provide = {
  kind: ProviderKind;
  /** The export or drive whose tracks to find it for. */
  drive: string;
  /** Which tracks [default: every one]. */
  tracks?: TrackSelector;
  /** Only this plugin's providers, or this provider: `<plugin>` or `<plugin>.<provider>`. */
  from?: string | null;
  /**
   * Also for tracks with what's found already, to replace it: otherwise only for tracks without
   * cover art, or without one of the tags a provider finds.
   */
  replace?: boolean;
};

/** What a provider finds for a track. */
export type ProviderKind =
  /** Cover art: an image. */
  | "artwork"
  /** Tags: a title, an artist, an album... */
  | "metadata";

/** The edits to make of what was found. */
export type PlanProvided = {
  kind: ProviderKind;
  /** The export or drive whose tracks they're for. */
  drive: string;
  /** The candidates chosen, each for its track, as they were found. */
  picks: Pick[];
  /** The images they're of, by id, as they were found: the answer's `images`, or those picked. */
  images?: { [key: string]: string };
  /**
   * Also over what the tracks have: otherwise a track with cover art keeps it, and a tag it
   * has is kept.
   */
  replace?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/** A candidate chosen for a track. */
export type Pick = {
  track: number;
  candidate: Found;
};

/** A candidate a provider found for a track. */
export type Found = {
  /** Its provider, `<plugin>.<provider>`. */
  provider: string;
  /** Where it's from, as the provider says. */
  source: string;
  /** What it is, in a line. */
  label: string;
  /** How sure the provider is that it's the track's, 0 to 1. */
  score: number;
  /** The image, by its id in the answer's `images`: an artwork provider's. */
  artwork?: string | null;
  /** The tags: a metadata provider's, each it has. */
  metadata?: TrackMetadata | null;
};

/** The tags a metadata provider has for a track: each it doesn't have left out. */
export type TrackMetadata = {
  /** The track's title. */
  title?: string | null;
  /** Its artist. */
  artist?: string | null;
  /** The album it's on. */
  album?: string | null;
  /** The year it came out. */
  year?: number | null;
  /** Its genre. */
  genre?: string | null;
  /** The record label. */
  label?: string | null;
  /** Its ISRC. */
  isrc?: string | null;
};

export type SetAutoPick = {
  /**
   * A candidate alone scoring this or more (0 to 1; more than 1: never) is picked for the user;
   * `null` (or left out) puts it back to its default.
   */
  auto_pick?: number | null;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

export type ChooseRole = {
  /** The role, or the part of the analysis (`grid`, `phrases`, `waveform`). */
  role: RoleOrPart;
  /**
   * The analyzer to read it from, `<plugin>.<analyzer>` (one with the role); `null` (or left
   * out) puts it back to its default.
   */
  analyzer?: string | null;
  /** Read it from no analyzer instead (`recording`: `sets publish` looks up no MusicBrainz IDs). */
  none?: boolean;
  /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
  overwrite_archive?: boolean;
};

/**
 * What an analyzer is chosen for: a role, or a part of a track's analysis. Their names never
 * clash.
 */
export type RoleOrPart = FieldRole | AnalysisPart;

/** Building a drive from a plugin's library source. */
export type SourceExport = {
  plugin: string;
  /** One of its library sources, by name. */
  source: string;
  /** As the source's `options` schema says. */
  options?: unknown;
  /**
   * The folders the plugin may read files in, absolute: chosen for this read alone, and only
   * audio files in them are copied.
   */
  folders: string[];
  /** The drive or folder to write to. */
  drive: string;
  /**
   * Playlists or folders (paths) to export, with the tracks they use. Empty: every track and
   * playlist, or the selection the target was last exported with.
   */
  playlists?: string[];
  /** Export every track and playlist, whatever the target was exported with last. */
  all?: boolean;
  /**
   * Replace a library the target holds that wasn't exported from the collection, or the
   * files on a target with no library.
   */
  replace?: boolean;
  /** Write to an archive or retired drive (see [`crate::fleet::check_target`]). */
  overwrite_archive?: boolean;
  /**
   * Export these tracks as one playlist instead of the collection's playlists (a queue
   * arranged in the player). Not with `playlists` or `all`.
   */
  queue?: QueueExport | null;
};

/** What `initialize` answers. */
export type Initialized = {
  /** Changes only when a change would break clients written for the previous one. */
  protocol: number;
  /** The sidecar's version. */
  version: string;
  /**
   * Features a client can check for: `progress`, `progress.scope`, `cancel`, `jobs.list`,
   * `shutdown.cancel`, `events`, `plan_id`, `describe`, `error.detail`, and `account` when the
   * sidecar was built with the Atmosphere account (the `account.*` and `*.publish.*` methods,
   * and `settings.import_published.*`).
   */
  capabilities: string[];
  /** Every method's name (`rpc.describe` says more about each). */
  methods: string[];
};

/** What `version` answers. */
export type VersionInfo = {
  version: string;
  methods: string[];
};

/** Whether there was something to cancel. */
export type Cancelled = {
  cancelled: boolean;
};

/** A running request, as `jobs.list` lists it. */
export type JobInfo = {
  /** `null` for a notification (and for `watch`). */
  id: RequestId | null;
  method: string;
  started: Timestamp;
  /** Waiting for a worker. */
  queued?: boolean;
};

/** An instant: RFC 3339 in UTC to the millisecond (`2026-12-16T12:34:56.789Z`). */
export type Timestamp = string;

/** What `events.subscribe` answers: from here on, events say what changes. */
export type Subscribed = {
  kinds: string[];
  /** The drives mounted now. */
  drives: MountedDrive[];
};

/** A mounted drive, as cheaply as it can be described: no database is read. */
export type MountedDrive = {
  root: string;
  /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
  id: string | null;
  /** Its adopted name, else the volume's name. */
  name: string;
  /** Whether it holds a rekordbox export (either database). */
  has_export: boolean;
};

export type Unsubscribed = {
  /** False when there was no subscription. */
  unsubscribed: boolean;
};

export type WatchStarted = {
  watching: boolean;
};

export type WatchStopped = {
  /** False when it wasn't watching. */
  stopped: boolean;
};

/** One drive's standing relative to its export's latest snapshot. */
export type DriveStatus = {
  drive: DeviceInfo;
  export: string | null;
  /**
   * The export head (left) vs. the drive (right): `identical`, `left_newer` (the drive is
   * behind: push), `right_newer` (the drive has newer changes: pull them), `diverged`... `None`
   * if not linked to an export.
   */
  relation: Relation | null;
  head: SnapshotInfo | null;
  /**
   * Back from a set: the drive is newer than the head only by what players add (history
   * lists, TAG LIST playlists), with this many history lists new or longer. Pulling saves them.
   */
  back_from_set: number | null;
  /** Settings that differ from the profile. */
  settings_drift: number;
  error: string | null;
};

/** Quick, hash-free description of a drive, for listings and UIs. */
export type DeviceInfo = {
  root: string;
  volume_name: string;
  id: string | null;
  name: string | null;
  export_id: string | null;
  /** Either database below. */
  has_export: boolean;
  /** `export.pdb` present (the Device Library every player reads, except the newest). */
  has_device_library: boolean;
  /**
   * OneLibrary `exportLibrary.db` present (the only database CDJ-3000X, OPUS-QUAD, XDJ-AZ...
   * read).
   */
  has_library_plus: boolean;
  pdb: PdbHeader | null;
  exported_at: Timestamp | null;
  summary: LibrarySummary | null;
  settings_files: string[];
  total_space: number | null;
  free_space: number | null;
  pending: PendingOp | null;
  lineage_len: number;
  last_known: LineageEntry | null;
  /** How `export.pdb` and OneLibrary differ, on a drive that has both (empty when they agree). */
  drift: LibraryDrift | null;
  /** rekordbox's automatic playlist sync to this drive, per database. */
  rekordbox_sync: RekordboxSync[];
};

/** Header fields useful for telling exports apart. */
export type PdbHeader = {
  page_size: number;
  num_tables: number;
  /** Incremented by rekordbox on every save; higher means a later revision of the *same* file. */
  sequence: number;
};

/** What a library holds, counted: [`Library::summary`]. */
export type LibrarySummary = {
  /** Tracks. */
  tracks: number;
  /** Playlists, not counting folders. */
  playlists: number;
  /** Folders. */
  folders: number;
  /**
   * Different artist tags, compared exactly: `A feat. B` is one of its own, and a blank one
   * counts too.
   */
  artists: number;
  /** The audio files' sizes added up, in bytes. */
  audio_bytes: number;
  /** The tracks' lengths added up, in seconds. */
  total_duration_secs: number;
  /** Tracks without artwork. */
  tracks_without_artwork: number;
};

export type PendingOp = {
  op: LineageOp;
  started: Timestamp;
  description: string;
  /** The undo copy it made before changing anything: putting it back takes it back. */
  undo_copy?: string | null;
  /**
   * The player name and colour the drive had before a sync, push or pack replaced its
   * `exportLibrary.db`, put back once it's done (see [`crate::player::stash`]).
   */
  player?: DbIdentity | null;
};

export type LineageOp =
  | ("pull" | "push" | "sync" | "merge" | "artwork" | "restore" | "clean")
  /** locallibrary saw this state (e.g. after a rekordbox export). */
  | "observed"
  /** One database built from the other (see [`crate::convert`]). */
  | "convert"
  /** Playlists, tracks or cues edited in place (see [`crate::edit`]). */
  | "edit"
  /** A subset of another drive's export written to this one (see [`crate::pack`]). */
  | "pack"
  /** rekordbox's collection written to this drive (see [`crate::collection_export`]). */
  | "export"
  /** Damaged files rewritten from a known-good copy (see [`crate::scrub`]). */
  | "repair"
  /**
   * Another drive's state a merge took in whole, recorded before the merged state (see
   * [`crate::merge`]).
   */
  | "merged_in"
  /** An operation from a newer version of locallibrary. */
  | "other";

/** The name and colour code in a OneLibrary database. */
export type DbIdentity = {
  name: string | null;
  /** rekordbox's background colour code (0: none). */
  colour: number | null;
};

export type LineageEntry = {
  fingerprint: Hash;
  at: Timestamp;
  op: LineageOp;
  snapshot?: Hash | null;
  /** Drive the content came from (sync/merge). */
  source?: string | null;
  tracks: number;
};

/**
 * Differences between a drive's two databases. rekordbox exports the same collection to both,
 * but they can drift apart (rekordbox applies some edits to only one of them), and then players
 * that read OneLibrary (CDJ-3000X, OPUS-QUAD...) show a different export from the others.
 */
export type LibraryDrift = {
  /** Tracks only `export.pdb` lists: OneLibrary players don't see them. */
  only_in_device_library: TrackRef[];
  /** Tracks only OneLibrary lists: older players don't see them. */
  only_in_onelibrary: TrackRef[];
  /** Tracks in both (same file) whose details differ. */
  changed_tracks: TrackChange[];
  /** Playlists (and folders, ending in `/`) in only one database, or with different contents. */
  playlists: string[];
  /** OneLibrary couldn't be read, so nothing could be compared. */
  error: string | null;
};

/** A track a diff names. */
export type TrackRef = {
  /** Row id inside its export. */
  id: number;
  /** "Artist - Title", for display. */
  name: string;
  /** Absolute device path of its audio file. */
  file_path: string;
};

/** A track whose details differ between two exports. */
export type TrackChange = {
  /** The track, as the newer export has it. */
  track: TrackRef;
  /** The details that differ. */
  fields: FieldChange[];
};

/** One of a track's details that differs. */
export type FieldChange = {
  /**
   * Which detail: `title`, `artist`, `album`, `genre`, `key`, `label`, `comment`, `bpm`,
   * `rating`, `color`, `file_size` or `artwork` (whether it has any).
   */
  field: string;
  /** Its value before, as text. */
  old: string;
  /** Its value after, as text. */
  new: string;
};

/**
 * rekordbox's automatic playlist sync to a drive (`playlists3.sync` / `playlists3Plus.sync`):
 * which playlists of its collection it keeps up to date there. Playlists locallibrary adds
 * aren't in it.
 */
export type RekordboxSync = {
  /** `device_library` (`export.pdb`) or `onelibrary`. */
  library: string;
  automatic: boolean;
  /** rekordbox collection the playlists come from (OneLibrary's `masterDbId`). */
  collection: number | null;
  /** Playlists and folders rekordbox tracks. */
  playlists: number;
};

export type Relation =
  | ("left_newer" | "right_newer")
  /** Same content. */
  | "identical"
  /** Same library, but both sides changed independently. */
  | "diverged"
  /** Different exports (little overlap): merge rather than sync. */
  | "unrelated"
  /** Same library, no way to tell which is newer. */
  | "undetermined";

/** Snapshot without its file list, for listings. */
export type SnapshotInfo = {
  id: Hash;
  short_id: string;
  export_id: string;
  parents: Hash[];
  created: Timestamp;
  message: string | null;
  source: SnapshotSource | null;
  fingerprint: Hash;
  summary: LibrarySummary;
  files: number;
  bytes: number;
  /**
   * Its labels (see [`Vault::add_label`]). Empty from [`Snapshot::info`]; the vault's
   * listings fill them in.
   */
  labels?: string[];
  /**
   * Off the line back from the export's latest: saved beside it (a drive back from a set, see
   * [`crate::sync::pull_beside`]). False from [`Snapshot::info`]; [`crate::api::history`]
   * fills it in.
   */
  beside?: boolean;
};

export type SnapshotSource = {
  drive_id: string | null;
  drive_name: string;
};

/** A drive [`list_drives`] lists, with the name of the export it's a clone of. */
export type ListedDrive = {
  root: string;
  volume_name: string;
  id: string | null;
  name: string | null;
  export_id: string | null;
  /** Either database below. */
  has_export: boolean;
  /** `export.pdb` present (the Device Library every player reads, except the newest). */
  has_device_library: boolean;
  /**
   * OneLibrary `exportLibrary.db` present (the only database CDJ-3000X, OPUS-QUAD, XDJ-AZ...
   * read).
   */
  has_library_plus: boolean;
  pdb: PdbHeader | null;
  exported_at: Timestamp | null;
  summary: LibrarySummary | null;
  settings_files: string[];
  total_space: number | null;
  free_space: number | null;
  pending: PendingOp | null;
  lineage_len: number;
  last_known: LineageEntry | null;
  /** How `export.pdb` and OneLibrary differ, on a drive that has both (empty when they agree). */
  drift: LibraryDrift | null;
  /** rekordbox's automatic playlist sync to this drive, per database. */
  rekordbox_sync: RekordboxSync[];
  /** The vault's name for the export `export_id` is, when the vault has it. */
  export: string | null;
};

/** What adopting a drive would do: give it an identity (`.locallibrary/state.json`), or a name. */
export type AdoptPlan = {
  drive: string;
  root: string;
  /** Its identity, if it has one already. */
  id: string | null;
  /** The name it will have. */
  name: string;
};

/** What every plan says besides its own fields, as `*.plan` returns it (see [`Planned`]). */
export type PlanFields = {
  /** Names the plan in `*.apply {"plan_id": ...}`. */
  plan_id: string;
  /**
   * The RPC method's name without `.plan`, except `eject` for `drive.eject.plan` and `set` for
   * `prep.plan`; for a plugin's operation, its name.
   */
  operation: string;
  /** What will change, in a few lines, for a confirmation dialog. */
  summary: string[];
  /** Every warning, the plan's own included. */
  warnings: string[];
  /**
   * The plugin's guard (`<plugin>.<check>`) the user made blocking that found something about
   * it: applying it is refused (`blocked`).
   */
  blocked?: string | null;
  /**
   * It deletes or overwrites something (files, tracks, a library, a disk): a dialog should
   * say so.
   */
  destructive: boolean;
  /** Applying it changes nothing. */
  noop: boolean;
  /** The drives (and files on this computer) it reads or writes, its clones included. */
  drives: Touched[];
  /**
   * The export's other mounted clones, which applying copies the drive it writes onto, but
   * those `left_alone`.
   */
  clones?: CloneTarget[];
  /** How long writing it to its drive will take, for a write big enough to matter. */
  estimate?: WriteEstimate | null;
  planned_at: Timestamp;
};

/** A drive, folder or file an operation reads or writes, and its state when it was planned. */
export type Touched = {
  /** The drive's root, or the folder or file on this computer. */
  root: string;
  name: string;
  /** Whether the operation writes to it (a sync's source is only read). */
  writes: boolean;
  /**
   * A drive (archive and retired drives are refused unless the plan allows it), rather than
   * files on this computer.
   */
  drive: boolean;
};

/**
 * A mounted clone of the export a plan writes, which applying the plan copies the drive it wrote
 * onto unless it's left alone (see `Planned::reaching_clones`).
 */
export type CloneTarget = {
  name: string;
  root: string;
  /**
   * Why it isn't copied onto (it's newer, diverged, or back from a set), also among the
   * plan's warnings.
   */
  left_alone?: string | null;
};

/** How long a write to a drive will take. */
export type WriteEstimate = {
  /** What the write asks of the drive. */
  work: Work;
  /** The result it's worked out from. `None`: the drive hasn't been measured. */
  speed: DriveSpeed | null;
  /** Seconds it will take, or at least take when `best_case`. */
  seconds?: number | null;
  /**
   * The write is longer than the rate has been seen to hold, so it could slow down past a cache
   * region the test didn't reach.
   */
  best_case: boolean;
  /** Which cost is the bigger. */
  limit?: Limit | null;
  /** Why the result may no longer hold. */
  stale?: Stale | null;
  /** The USB link the drive is on, in bits a second, when it's near or below the drive's rate. */
  port_limit_bps?: number | null;
  /** The drive was timed for this plan, with a short test whose files are gone. */
  ran_test: boolean;
};

/** What a write asks of a drive. */
export type Work = {
  /** Bytes to write. */
  bytes: number;
  /** Files to make. */
  files: number;
  /** Folders to make: those the files go in that the drive doesn't have. */
  folders: number;
  /**
   * What else the time depends on that isn't the drive (downloads, transcoding), as a line
   * says it.
   */
  plus?: string | null;
};

/** What a drive costs to write to, as measured on it. */
export type DriveSpeed = {
  /** Bytes a second, once the drive has settled. */
  bytes_per_sec: number;
  /** Microseconds to make a small file. */
  create_us: number;
  /** Microseconds to make a folder. */
  mkdir_us: number;
  /**
   * How many bytes the rate has been seen to hold for. `None`: it fell during the test and this
   * is the rate past the drive's cache region, good for any size.
   */
  holds_for: number | null;
  /** When it was measured. */
  measured_at: Timestamp;
  /** What measured it. */
  measured_by: MeasuredBy;
  /** The USB link the drive was on then, in bits a second. */
  link_bps?: number | null;
  /** How many bytes the caller had logged written to the drive then, if it keeps count. */
  logged_bytes?: number | null;
};

/** What measured a drive's speed. */
export type MeasuredBy =
  /** A timed write of a scratch file. */
  | "test"
  /** A real write to the drive, whose rate replaced the test's. */
  | "write";

/** Which of a write's costs is the bigger. */
export type Limit =
  /** The drive's sustained rate: the bytes take longest. */
  | "rate"
  /** Making files and folders takes longest. */
  | "files";

/** Why a stored result may no longer hold. */
export type Stale =
  /** Measured this many days ago. */
  | {
    reason: "old";
    /** Days since it was measured. */
    days: number;
  }
  /** This many bytes written since, a capacity's worth or more. */
  | {
    reason: "worn";
    /** Bytes written since it was measured. */
    bytes: number;
  }
  /** Measured on a link of `then` bits a second, and now on `now`. */
  | {
    reason: "moved";
    /** The link it was measured on. */
    then: number;
    /** The link it's on now. */
    now: number;
  };

export type LibraryPage = {
  summary: LibrarySummary;
  /** Its tracks are the page asked for (every track when unpaged). */
  library: Library;
  /** Set when paged. */
  page?: Page | null;
};

/** A rekordbox library as seen on a device export. */
export type Library = {
  /** Every track, in the order the export lists them. */
  tracks: Track[];
  /**
   * The playlists and folders, each pointing to its folder by `parent_id`:
   * [`Library::display_order`] puts them in the order they're shown.
   */
  playlists: Playlist[];
  /** Number of history playlists (players record what was played). */
  history_playlists: number;
  /**
   * The history playlists themselves (and, in OneLibrary, their folders), shaped like
   * playlists.
   */
  history: Playlist[];
};

/**
 * A track: its tags as rekordbox keeps them, and where its files are on the drive. A text tag it
 * doesn't have is empty, a number it doesn't have 0.
 */
export type Track = {
  /** Row id inside this export. Only meaningful within one export. */
  id: number;
  /** The title. */
  title: string;
  /** The artist, as one credit (`A feat. B`): [`artist_credits`] splits it. */
  artist: string;
  /** The album's title. */
  album: string;
  /** The album's artist. */
  album_artist: string;
  /** The genre. */
  genre: string;
  /** The record label. */
  label: string;
  /**
   * The musical key, in whichever notation rekordbox shows (`8A`, `Am`, `1m`):
   * [`crate::harmony::Camelot::parse`] reads any of them.
   */
  key: string;
  /** The remixer. */
  remixer: string;
  /** The original's artist, for a remix or a cover. */
  original_artist: string;
  /** The composer. */
  composer: string;
  /** The comment tag. */
  comment: string;
  /** The mix's name (`Extended Mix`). */
  mix_name: string;
  /** The ISRC as tagged, which may have hyphens: [`isrc()`] tidies it. */
  isrc: string;
  /** Beats per minute (as analysed). */
  bpm: number;
  /** Length, in whole seconds. */
  duration_secs: number;
  /** The release year. */
  year: number;
  /** Its number on its album. */
  track_number: number;
  /** Its album's disc number. */
  disc_number: number;
  /** 0-5 stars. */
  rating: number;
  /** Its track colour, `None` when it has none. */
  color: TrackColor | null;
  /** How many times it's been played, as rekordbox counts them. */
  play_count: number;
  /** Bitrate, in kbps. */
  bitrate: number;
  /** Sample rate, in Hz. */
  sample_rate: number;
  /** Bits per sample (16, 24). */
  sample_depth: number;
  /** The audio file's size, in bytes. */
  file_size: number;
  /** Absolute device path of the audio file, e.g. `/Contents/Artist/Album/Track.mp3`. */
  file_path: string;
  /** Device path of the primary analysis file (`.DAT`); `.EXT`/`.2EX` sit next to it. */
  analyze_path: string;
  /** When it was added to the library, `YYYY-MM-DD`. */
  date_added: string;
  /** When it was released, `YYYY-MM-DD`. */
  release_date: string;
  /** Row id of its artwork inside this export, `None` when it has none. */
  artwork_id: number | null;
  /** Device path of the artwork thumbnail, if any. */
  artwork_path: string | null;
};

/** rekordbox's eight track colours. */
export type TrackColor =
  /** Pink, rekordbox's colour 1. */
  | "pink"
  /** Red, rekordbox's colour 2. */
  | "red"
  /** Orange, rekordbox's colour 3. */
  | "orange"
  /** Yellow, rekordbox's colour 4. */
  | "yellow"
  /** Green, rekordbox's colour 5. */
  | "green"
  /** Aqua, rekordbox's colour 6. */
  | "aqua"
  /** Blue, rekordbox's colour 7. */
  | "blue"
  /** Purple, rekordbox's colour 8. */
  | "purple";

/** A playlist, or a folder of them: a node of the playlist tree. */
export type Playlist = {
  /** Row id inside this export. Only meaningful within one export. */
  id: number;
  /** `None` for top-level nodes. */
  parent_id: number | null;
  /** Its name, as the tree shows it. */
  name: string;
  /** Whether it's a folder, holding other nodes instead of tracks. */
  is_folder: boolean;
  /** Its place among the nodes in its folder: lowest first, then by id. */
  sort_order: number;
  /** Track ids in playlist order (empty for folders). */
  track_ids: number[];
};

export type Page = {
  offset: number;
  /** How many tracks the page holds. */
  count: number;
  /** How many tracks the library has. */
  total: number;
};

/** The playlist tree without the tracks: what a sidebar shows. */
export type PlaylistTree = {
  playlists: PlaylistNode[];
  /** The history lists players recorded (in folders, on OneLibrary). */
  history: PlaylistNode[];
};

/** A playlist or folder in [`PlaylistTree`]. */
export type PlaylistNode = {
  id: number;
  name: string;
  /** Through its folders, e.g. `Sets/2026/Warmup`. */
  path: string;
  folder: boolean;
  /** Entries in a playlist (a track can be in it twice); 0 for a folder. */
  tracks: number;
  /** The entries' total length. */
  duration_secs: number;
  /** A folder's contents, in display order. */
  children?: PlaylistNode[];
};

export type TracksById = {
  /** In the order asked for. */
  tracks: Track[];
  /** Ids the library doesn't have. */
  missing: number[];
};

export type TracksPage = {
  /** Tracks matching, before `offset` and `limit`. */
  total: number;
  total_duration_secs: number;
  tracks: Track[];
};

/**
 * [`TrackAnalysis`] with only the waveforms asked for, in the encoding asked for. With the
 * defaults it's the same as [`TrackAnalysis`].
 */
export type AnalysisView = {
  beats: Beat[];
  cues: Cue[];
  preview: WaveformData | null;
  detail: WaveformData | null;
  structure: SongStructure | null;
};

/** A cue point: a hot cue, a memory cue or a loop. */
export type Cue = {
  /** `None` for memory cues; `Some(0)` = hot cue A, `Some(1)` = B, ... */
  hot_cue: number | null;
  /** Where it is (where a loop starts), in milliseconds from the start of the track. */
  start_ms: number;
  /** End of the loop, for loops. */
  end_ms: number | null;
  /** Its comment, empty when it has none. Only the extended list has it. */
  comment: string;
  /**
   * Its colour as the file stores it, 8-bit RGB: `None` when the file stores none (or black).
   * Only the extended list has it.
   */
  color: number[] | null;
  /**
   * A memory cue's or loop's colour: a row of rekordbox's colour table (1 pink ... 8 purple,
   * as [`crate::model::TrackColor`]), 0 for none. Only the extended list has it.
   */
  color_id: number;
  /**
   * A loop's length in beats as rekordbox stored it, numerator and denominator (4/1, 1/2),
   * when it was set on the grid. Only the extended list has it.
   */
  loop_beats: LoopBeats | null;
  /**
   * A loop that plays round by itself once playback reaches it (rekordbox's active loop). Only
   * the basic list has it.
   */
  active_loop: boolean;
};

export type LoopBeats = [numerator: number, denominator: number];

/** A waveform as asked for. */
export type WaveformData = Waveform | PackedWaveform;

/** A waveform as drawn: columns of two layers each, from the start of the track. */
export type Waveform = {
  /** The kind of waveform it was made from. */
  style: WaveformStyle;
  /**
   * Columns per second of audio for scrolling (detail) waveforms; `None` for previews, whose
   * columns span the whole track.
   */
  columns_per_sec: number | null;
  /** The columns, from the start of the track. */
  columns: WaveColumn[];
};

/** Which kind of rekordbox waveform a [`Waveform`] was made from, which decides how it's drawn. */
export type WaveformStyle =
  /** Monochrome blue, older players (`PWAV`, `PWV3`). */
  | "blue"
  /** Colour by frequency content, nexus 2 and later (`PWV4`, `PWV5`). */
  | "rgb"
  /**
   * Lows, mids and highs drawn over one another, the CDJ-3000's (`PWV6`, `PWV7`), and what
   * analyzer plugins give ([`Bands`]).
   */
  | "three_band";

/** One column of a waveform: a back layer and a (shorter, brighter) front layer drawn over it. */
export type WaveColumn = {
  /** Drawn first, behind `front`. */
  back: WaveLayer;
  /**
   * Drawn over `back`. Of zero height when the column has one layer (blue waveforms, the colour
   * detail one).
   */
  front: WaveLayer;
};

/** One drawn layer of a waveform column. */
export type WaveLayer = {
  /** 0.0-1.0 of the waveform's full height. */
  height: number;
  /** Its colour, 8-bit RGB. */
  color: number[];
};

/** A [`Waveform`] packed for sending: each layer's heights and colours as bytes in base64. */
export type PackedWaveform = {
  /** Always `base64`; a [`Waveform`] has none. */
  encoding: string;
  style: WaveformStyle;
  columns_per_sec: number | null;
  /** How many columns. */
  columns: number;
  back: PackedLayer;
  /** `None` when no column has a front layer (scrolling waveforms and blue ones). */
  front: PackedLayer | null;
};

/** One layer of a [`PackedWaveform`]. */
export type PackedLayer = {
  /** One byte a column: its height, 0-255 of the waveform's full height. */
  heights: string;
  /** Three bytes a column: its red, green and blue. */
  colors: string;
};

/**
 * Something a front end can offer to resolve an error: call a method, or send the request that
 * failed again with some parameters added (`method` absent), or again with administrator rights.
 */
export type Action = {
  /** What a button offering it says. */
  label: string;
  /**
   * The RPC method to call (`pull.apply`, `sync.plan`). Absent: the request that failed, again,
   * with `params` added to its own.
   */
  method?: string | null;
  /**
   * The parameters: the method's, or the ones to add to the request that failed. `null`
   * means a value the user has to give (a name, a path).
   */
  params: { [key: string]: unknown };
  /** Run it with administrator rights (restart the sidecar elevated first). */
  elevate?: boolean;
};

export type TracksAnalysis = {
  /** In the order asked for. */
  tracks: AnalysedTrack[];
  /** Ids the library doesn't have. */
  missing: number[];
};

/** One track's analysis in [`TracksAnalysis`]. */
export type AnalysedTrack = {
  track: number;
  analysis: AnalysisView;
};

export type PluginFields = {
  /** Tracks with fields kept for their audio file as it is now; the others are left out. */
  tracks: TrackPluginFields[];
  /** Ids asked for that the library doesn't have. */
  missing: number[];
};

/** One track's fields in [`PluginFields`]. */
export type TrackPluginFields = {
  track: number;
  /** Each analyzer's fields, by plugin id, then analyzer. */
  plugins: { [key: string]: { [key: string]: { [key: string]: FieldValue } } };
};

/**
 * A field's value, as an analyzer answers it and the host keeps it: of the type the manifest
 * declares (numbers are finite, as JSON's are), or null for one worked out with nothing to show
 * (a track left out of an answer has no value: it wasn't worked out).
 */
export type FieldValue =
  /** A whole number. */
  | number
  /** A number, finite. */
  | number
  /** True or false. */
  | boolean
  /** A string. */
  | string
  /** A list of strings. */
  | string[]
  /** Worked out, with nothing to show. */
  | null;

/**
 * Everything known about one track on a drive: its details, where it's filed, problems with it
 * and a summary of its analysis.
 */
export type TrackDetails = {
  track: Track;
  /** Whether the audio file is on the drive. */
  audio_present: boolean;
  /** Playlists holding the track, by path, sorted. */
  playlists: string[];
  /** History lists (what players recorded) holding the track, by name. */
  history: string[];
  /** My Tags, as `Category/Tag`. Empty when the drive's tag database can't be read. */
  tags: string[];
  /** Other tracks on the drive that are the same recording (artist, title and duration). */
  copies: TrackRef[];
  analysis: AnalysisSummary;
};

/**
 * What a track's analysis files hold, counted rather than listed (`track.analysis` and
 * `cues.list` have the full data).
 */
export type AnalysisSummary = {
  /** Whether the drive has the track's analysis files. */
  analysed: boolean;
  beats: number;
  bars: number;
  /** The beat grid's slowest and fastest tempo. */
  tempo_range: BpmRange | null;
  hot_cues: number;
  memory_cues: number;
  /** Hot cues and memory cues that are loops. */
  loops: number;
  /** Whether there's a scrolling (detail) waveform. */
  waveform: boolean;
  mood: Mood | null;
  phrases: PhraseSummary[];
};

export type BpmRange = [low: number, high: number];

export type PhraseSummary = {
  /** `Intro`, `Up`, `Verse 2`... */
  kind: string;
  bars: number;
};

export type HarmonicMatch = {
  track: Track;
  /** Camelot code, e.g. `8A`. */
  key: string;
  /** `same key`, `±1`, `relative` or `energy boost`. */
  relation: string;
  /** 0.02 is 2% apart (half and double time allowed). */
  tempo_gap: number;
};

/** What can be undone: every change kept, newest first, each by the id `undo` takes. */
export type UndoList = {
  changes: KeptChange[];
  /** Embeds left out, as they (or the vault) can't be read. */
  warnings?: string[];
};

/** A change kept so `undo` can take it back. */
export type KeptChange =
  /** A change to a drive, with its undo copy kept on the drive. */
  | {
    kind: "drive";
    drive: string;
    root: string;
    id: string;
    created: Timestamp;
    reason: string;
    files: string[];
    /**
     * Its place among the drive's undo copies, counting up (0: made by a version that didn't number
     * them).
     */
    seq: number;
    /** How many of `files` are audio (removed tracks' files, which may be their only copy). */
    audio: number;
    /**
     * When an undo took it: the undo copy that undo put back. Putting this one back redoes what the
     * undo took back; `undo` passes it by.
     */
    undoes?: string | null;
    /** Each of `files` as the undo copy holds it, by content. */
    hashes?: { [key: string]: Hash };
    /**
     * What its change left in each file putting it back replaces or removes, by content (`null`:
     * absent). Missing when the change didn't finish, or an earlier version made the undo copy.
     */
    after?: { [key: string]: Hash | null } | null;
    /**
     * Files its change was to write in place that weren't there when it was taken (an image's
     * medium copy rekordbox didn't leave, audio going back to before its removal puts back):
     * putting it back removes them.
     */
    added?: string[];
    /**
     * Other files its change wrote that weren't there, under names older undo copies hold (an image
     * where a removed track's was), by content. Putting it back leaves them; they say that what's
     * there is locallibrary's own.
     */
    wrote?: { [key: string]: Hash };
    /**
     * Files its change deleted that it doesn't hold, as rekordbox's next export puts them back
     * (see [`crate::edit::Edit::DeleteWithoutUndoCopy`]): putting it back leaves their tracks without
     * them until then.
     */
    without_undo_copy?: string[];
    /** Recorded edits putting it back takes off the journal. */
    journal: number;
    /** It's the one `undo` takes back. */
    next: boolean;
  }
  /**
   * Art embedded in audio files on this computer, with the files as they were kept in the
   * vault.
   */
  | {
    kind: "art";
    id: string;
    created: Timestamp;
    /** The image that went in. */
    image: string;
    files: EmbeddedFile[];
  };

export type EmbeddedFile = {
  /** The audio file. */
  path: string;
  /** Its copy as it was, in the undo copy's folder. */
  saved: string;
  /** Its modification time before (put back with it). */
  mtime_before: UnixSeconds;
  /** The file once the art went in: it's only put back while it's still that. */
  size: number;
  mtime: UnixSeconds;
  /**
   * What it held once the art went in, by content: its size and mtime, taken moments after it
   * was written, can't tell a rewrite in the same second or two (see [`fsutil::settled`]).
   * Missing from embeds an earlier version made, which go by size and mtime alone.
   */
  hash?: Hash | null;
};

/** What putting an undo copy back would change. */
export type UndoPlan = {
  drive: string;
  root: string;
  undo_copy: UndoCopyInfo;
  /** Going back to before a change: the drive's changes since it, newest first, taken back too. */
  later: UndoCopyInfo[];
  /** The files that change. */
  files: FileChange[];
  /** How the playlists and tracks change, from the drive as it is to the drive put back. */
  diff: PlaylistDiff;
  /** History lists on the drive that the undo copy doesn't have: putting it back drops them. */
  history_lists: string[];
  /** Recorded edits taken off the journal: `edits replay` won't make them again. */
  journal: JournalEntry[];
  /**
   * Tracks that come back without the audio their change left out of its undo copy, which
   * rekordbox's next export puts back.
   */
  audio_without_undo_copy: string[];
  /**
   * Tracks the undo copy lists whose audio is neither on the drive nor in the undo copy: putting it
   * back is refused unless forced.
   */
  missing_audio: string[];
};

export type UndoCopyInfo = {
  id: string;
  created: Timestamp;
  reason: string;
  files: string[];
  /**
   * Its place among the drive's undo copies, counting up (0: made by a version that didn't number
   * them).
   */
  seq: number;
  /** How many of `files` are audio (removed tracks' files, which may be their only copy). */
  audio: number;
  /**
   * When an undo took it: the undo copy that undo put back. Putting this one back redoes what the
   * undo took back; `undo` passes it by.
   */
  undoes?: string | null;
  /** Each of `files` as the undo copy holds it, by content. */
  hashes?: { [key: string]: Hash };
  /**
   * What its change left in each file putting it back replaces or removes, by content (`null`:
   * absent). Missing when the change didn't finish, or an earlier version made the undo copy.
   */
  after?: { [key: string]: Hash | null } | null;
  /**
   * Files its change was to write in place that weren't there when it was taken (an image's
   * medium copy rekordbox didn't leave, audio going back to before its removal puts back):
   * putting it back removes them.
   */
  added?: string[];
  /**
   * Other files its change wrote that weren't there, under names older undo copies hold (an image
   * where a removed track's was), by content. Putting it back leaves them; they say that what's
   * there is locallibrary's own.
   */
  wrote?: { [key: string]: Hash };
  /**
   * Files its change deleted that it doesn't hold, as rekordbox's next export puts them back
   * (see [`crate::edit::Edit::DeleteWithoutUndoCopy`]): putting it back leaves their tracks without
   * them until then.
   */
  without_undo_copy?: string[];
};

/** A file undoing changes. */
export type FileChange = {
  /** The file, as a drive key. */
  path: string;
  /**
   * `put back` (it's gone), `replaced` (it differs) or `removed` (it wasn't there before the
   * change).
   */
  change: string;
  bytes: number;
};

/** How the playlists and tracks of one library differ from another's. */
export type PlaylistDiff = {
  /** What the left side is called (a drive's name, `snapshot 1a2b3c`). */
  left: string;
  /** What the right side is called. */
  right: string;
  /** Tracks (in the collection) only on the right. */
  added_tracks: TrackRef[];
  /** Tracks only on the left. */
  removed_tracks: TrackRef[];
  /** Tracks on both sides whose details differ. */
  changed_tracks: TrackChange[];
  /** Playlists (and folders, ending in `/`) only on the right. */
  added_playlists: string[];
  /** Playlists (and folders) only on the left. */
  removed_playlists: string[];
  /** Playlists on both sides whose entries differ. */
  changed_playlists: PlaylistChanges[];
  /** Playlists on both sides with the same entries in the same order. */
  unchanged_playlists: number;
};

/** How the entries of one playlist on both sides differ. */
export type PlaylistChanges = {
  /** The playlist's path, as people read it (`Shows/Friday`). */
  path: string;
  /** Entries only on the right, at their (1-based) position there. */
  added: DiffEntry[];
  /** Entries only on the left, at their position there. */
  removed: DiffEntry[];
  /** Entries on both sides that changed place relative to the others. */
  moved: MoveOutput[];
};

/** A playlist entry only one side has. */
export type DiffEntry = {
  /** The entry's track. */
  track: TrackRef;
  /** Its 1-based position in the playlist on its side. */
  position: number;
};

/** A stretch of beats of one kind in a track's song structure. */
export type PhraseOutput = {
  /** What kind of phrase it is. */
  kind: PhraseKind;
  /** 1-based beat numbers into the beat grid; the phrase runs up to (not including) `end_beat`. */
  start_beat: number;
  /** The 1-based beat the phrase ends at, which isn't part of it. */
  end_beat: number;
  /** Beat where a fill-in leads into the next phrase. */
  fill_beat: number | null;
};

export type JournalEntry = {
  at: Timestamp;
  edits: EditOutput[];
  /** What the edits did, as described when they were applied. */
  changes: string[];
  /** The undo copy made before them, which `restore` undoes them with. */
  undo_copy?: string | null;
};

/** A playlist entry both sides have, in a different place. */
export type MoveOutput = {
  /** The entry's track. */
  track: TrackRef;
  /** 1-based position on the left. */
  from: number;
  /** 1-based position on the right. */
  to: number;
};

export type Comparison = {
  relation: Relation;
  confidence: Confidence;
  suggestion: Suggestion;
  left: SideSummary;
  right: SideSummary;
  evidence: Evidence[];
  /** Shared tracks / tracks in the smaller library. */
  overlap: number;
  /** From the older side to the newer one (left -> right when undetermined). */
  diff: LibraryDiff;
};

export type Confidence = "low" | "medium" | "high";

/** What to do about it. */
export type Suggestion =
  | ("nothing" | "update_right" | "update_left" | "merge")
  /** Diverged: pick a side explicitly, or merge. */
  | "choose_or_merge";

export type SideSummary = {
  label: string;
  id: string | null;
  export_id: string | null;
  fingerprint: Hash | null;
  tracks: number;
  playlists: number;
  sequence: number | null;
  exported_at: Timestamp | null;
  changed_since_last_sync: boolean;
  interrupted_operation: boolean;
  last_synced: Timestamp | null;
};

export type Evidence = {
  signal: string;
  favors: Favors;
  detail: string;
};

export type Favors = "left" | "right" | "neither";

/**
 * Differences between two exports *of the same library*. Tracks are matched by file path,
 * which rekordbox keeps stable across exports; playlists by their place in the folder tree.
 */
export type LibraryDiff = {
  /** Tracks only the newer export has. */
  added_tracks: TrackRef[];
  /** Tracks only the older export has. */
  removed_tracks: TrackRef[];
  /** Tracks both have, whose details differ. */
  changed_tracks: TrackChange[];
  /** Paths of the playlists and folders only the newer export has (folders end in `/`). */
  added_playlists: string[];
  /** Paths of the playlists and folders only the older export has (folders end in `/`). */
  removed_playlists: string[];
  /** Playlists whose contents or order differ. */
  changed_playlists: string[];
};

export type SyncPreview = {
  comparison: Comparison;
  /** `None` when nothing needs to happen. */
  source: string | null;
  target: string | null;
  plan: SyncPlan | null;
  /**
   * The drives diverged, but the target's changes are all player-made (it came back from a
   * set): it is saved in the vault before being overwritten (see [`crate::after_set`]).
   */
  after_set?: AfterSet | null;
};

export type SyncPlan = {
  /** Source drive name, or `snapshot <id>`. */
  source: string;
  target_name: string;
  target: string;
  copies: PlannedCopy[];
  deletes: PlannedDelete[];
  unchanged: number;
  copy_bytes: number;
  delete_bytes: number;
  copies_by_class: ClassCounts;
  deletes_by_class: ClassCounts;
  free_space: number | null;
  /** Allocation unit of the target filesystem, used to estimate space. */
  cluster_size: number;
  /** Whether the copies fit in the free space (deletes happen last). */
  fits: boolean;
  warnings: string[];
};

export type PlannedCopy = {
  path: string;
  size: number;
  mtime: UnixSeconds;
  class: FileClass;
  reason: CopyReason;
  hash?: Hash | null;
  /** Size of the file being replaced. */
  target_size?: number | null;
};

export type CopyReason = "new" | "changed";

export type PlannedDelete = {
  path: string;
  size: number;
  class: FileClass;
};

export type ClassCounts = {
  audio: number;
  analysis: number;
  artwork: number;
  database: number;
  other: number;
};

/** Which way a sync between two diverged drives can go. */
export type AfterSet = {
  /** The last state both held. */
  common: SnapshotInfo;
  /** The drive whose changes are all player-made: it is overwritten, after being saved. */
  back_from_set: DriveChanges;
  /** The other drive (a new export, an edit...). */
  newer: DriveChanges;
  /** Whether `left` (as given) is the drive back from the set. */
  left_is_back_from_set: boolean;
};

/** What changed on one drive since the last state both drives held. */
export type DriveChanges = {
  drive: string;
  /** History lists added (players add one per session). */
  history_lists: string[];
  /**
   * Analysis files rewritten for tracks that were already there (memory cues saved on a
   * player).
   */
  cue_files: number;
  /** Playlists a CDJ-3000X makes from its Tag List. */
  tag_lists: string[];
  /** Changes players don't make: new or removed tracks, edited playlists, new audio... */
  other: string[];
};

export type SyncResult = {
  source: string | null;
  target: string | null;
  report: SyncReport | null;
  /**
   * Snapshots taken along the way (after a set: the state the drive came back with, then the
   * result).
   */
  saved?: SnapshotInfo[];
};

export type SyncReport = {
  copied: number;
  copied_bytes: number;
  deleted: number;
  deleted_bytes: number;
  unchanged: number;
  fingerprint: Hash | null;
};

export type SyncManyPreview = {
  source_name: string;
  source: string;
  /** One entry per other drive; `plan` is `None` for drives already identical to the source. */
  targets: SyncPreview[];
};

/** One target of a [`sync_many_apply`]. */
export type TargetResult = {
  target: string;
  name: string;
  report: SyncReport | null;
  /** Why this target failed (the others carry on). */
  error: TargetError | null;
};

export type TargetError = {
  kind: string;
  message: string;
};

/** What saving a drive in the vault (`pull`) would do. */
export type PullPlan = {
  drive: string;
  root: string;
  /** The export it's saved into. */
  export: string;
  /** The vault has no such export yet (or no vault at all): pulling starts it. */
  new_export: boolean;
  /**
   * The export's latest snapshot (left) against the drive (right): `right_newer` means the
   * drive holds changes the vault lacks, `identical` that it's saved already. `None` when the
   * export has no snapshot yet.
   */
  relation: Relation | null;
  /** The export's latest snapshot. */
  head: SnapshotInfo | null;
};

export type PullReport = {
  export: string;
  export_id: string;
  snapshot: SnapshotInfo | null;
  up_to_date: boolean;
  imported_files: number;
  imported_bytes: number;
  /**
   * Of the new files, those made from rekordbox's collection's copy of the file, copy-on-write
   * where the volume can (with [`crate::vault::prefs::VaultPrefs::copy_on_write`] on); the rest
   * were copied from the drive.
   */
  from_collection: number;
  reused_files: number;
};

export type PushPreview = {
  snapshot: SnapshotInfo;
  plan: SyncPlan;
};

export type MergePlan = {
  source: string;
  target: string;
  new_tracks: PlannedTrack[];
  /** Source tracks already in the target. */
  matched_tracks: number;
  /** Those whose details, file, analysis or My Tags differ: the target's stay as they are. */
  differing_tracks: TrackChange[];
  /**
   * Tracks only the source's OneLibrary lists. A merge reads the source's export.pdb, so
   * they aren't brought across, and with any the source isn't taken in.
   */
  source_onelibrary_only: TrackRef[];
  /**
   * Whether the target holds everything the source has once merged (every track, its
   * playlists and history), `differing_tracks` aside. Then the source's state goes into the
   * target's lineage, so a `sync` afterwards copies the merged drive over the source.
   */
  takes_in_source: boolean;
  playlists: PlannedPlaylist[];
  artwork_files: number;
  copy_bytes: number;
  /** Estimated space needed on the target (cluster-rounded, including the new database). */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
  /** History playlists to bring across (with [`MergeOptions::history`]). */
  history: string[];
  /** New tracks that bring My Tags along. */
  tagged_tracks: number;
  /** My Tag categories and tags the target gets for them. */
  new_tags: Created[];
};

export type PlannedTrack = {
  source_id: number;
  name: string;
  /** Target key of the audio file. */
  audio: string;
  renamed: boolean;
  size: number;
};

export type PlannedPlaylist = {
  /** Target path of the playlist. */
  path: string;
  create: boolean;
  tracks_added: number;
};

/** A category or tag an edit creates. */
export type Created = {
  /** `Category` or `Category/Tag`. */
  path: string;
  database: Source;
};

/** One of the two databases that hold My Tags. */
export type Source =
  /** `exportExt.pdb`, for players that read `export.pdb`. */
  | "export_ext"
  /** OneLibrary's `exportLibrary.db`. */
  | "one_library";

export type MergeReport = {
  tracks_added: number;
  tracks_matched: number;
  playlists_created: number;
  playlist_entries_added: number;
  artwork_added: number;
  history_playlists_added: number;
  hot_cue_bank_lists_added: number;
  /** New tracks given My Tags (in either database). */
  tagged_tracks: number;
  copied_bytes: number;
  undo_copy: string | null;
  fingerprint: Hash | null;
};

export type ConvertPlan = {
  drive: string;
  root: string;
  to: Target;
  /**
   * The drive already has that database, and it's rebuilt, dropping what only it has (the
   * warnings name it).
   */
  replaces: boolean;
  /**
   * The drive already has that database, and it keeps what it has. The counts below are then
   * what it gains: tracks it lacks, playlists it lacks or that gain entries, folders made for
   * them, and history lists it lacks.
   */
  adds: boolean;
  tracks: number;
  playlists: number;
  folders: number;
  history_playlists: number;
  /** Artwork images copied under the other database's file names. */
  artwork: number;
  /**
   * Tracks whose My Tags come along from the other database's tags (that gain some, when
   * adding).
   */
  tagged_tracks: number;
  /** Space needed: the new database, copied artwork, and the undo copy of the database files. */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
};

/** What a conversion made (added, when the drive had the database: see [`ConvertPlan::adds`]). */
export type ConvertReport = {
  tracks: number;
  playlists: number;
  history_playlists: number;
  artwork: number;
  /** Tracks with My Tags in the converted database's tags (that gained some, when adding). */
  tagged_tracks: number;
  /** OneLibrary cue rows made from analysis files. */
  cues: number;
  undo_copy: string | null;
  fingerprint: Hash | null;
};

export type VaultInfo = {
  root: string;
  stats: VaultStats;
  /** Size of the copies `art embed` keeps of the files it rewrote, for `art unembed`. */
  embed_undo_copy_bytes: number;
  exports: ExportRecord[];
  /** When this vault is a copy of another (`vault copy`): when it was made. */
  copy_of?: CopyRecord | null;
};

export type VaultStats = {
  exports: number;
  snapshots: number;
  objects: number;
  object_bytes: number;
  drives: number;
};

export type ExportRecord = {
  id: string;
  name: string;
  head: Hash | null;
  created: Timestamp;
  updated: Timestamp;
};

/** A copy of a vault: kept in the copy as `copy.json`, and in the vault's `copies.json`. */
export type CopyRecord = {
  path: string;
  /** The vault copied: its id, and where it was. */
  vault: string;
  from: string;
  /** When the latest copy started. */
  started: Timestamp;
  /** When the latest copy finished; `None` while one runs, or after one was stopped. */
  finished: Timestamp | null;
  /** When a copy last finished with every snapshot: the copy holds the vault as it was then. */
  last_complete: Timestamp | null;
  snapshots: number;
  objects: number;
  bytes: number;
  problems?: string[];
  /**
   * A hash of what the copy held besides stored files (snapshots, exports, labels, the
   * vault's other records) when the latest copy finished: one that changed since was written
   * to.
   */
  contents?: Hash | null;
};

export type GcReport = {
  removed_objects: number;
  freed_bytes: number;
  removed_snapshots: number;
  dry_run: boolean;
};

export type VerifyReport = {
  checked: number;
  corrupt: string[];
  missing: string[];
  /** Snapshots whose manifest no longer hashes to its id. */
  damaged_snapshots: Hash[];
};

export type PruneReport = {
  exports: ExportPrune[];
  removed_snapshots: number;
  /**
   * Stored files removed: no snapshot left uses them. With `dry_run`, the ones that would
   * be.
   */
  removed_objects: number;
  freed_bytes: number;
  dry_run: boolean;
  warnings: string[];
};

export type ExportPrune = {
  export: string;
  /** Newest first. */
  kept: KeptSnapshot[];
  /** Newest first. */
  removed: SnapshotInfo[];
};

export type KeptSnapshot = {
  snapshot: SnapshotInfo;
  reasons: KeepReason[];
  /** With `drive`: the drives last seen holding it. */
  drives?: string[];
  /** With `history`: the history lists no newer kept snapshot holds. */
  history?: string[];
};

/** Why a snapshot stays. */
export type KeepReason =
  | ("label" | "last" | "daily" | "weekly")
  /** The export's latest. */
  | "latest"
  /** A drive was last seen holding it. */
  | "drive"
  /** The newest snapshot holding a history list. */
  | "history"
  /** Its databases couldn't be read, so what history lists it holds isn't known. */
  | "unreadable";

export type CopyReport = {
  /** The folder copied to, or `<plugin>:<destination>` for a plugin's destination. */
  path: string;
  /** Snapshots the copy holds now. */
  snapshots: number;
  snapshots_copied: number;
  objects_copied: number;
  bytes_copied: number;
  /** Stored files the copy had already. */
  objects_present: number;
  /** With `verify`: files the copy had that had changed, copied again. */
  objects_repaired: number;
  /** With `mirror`: what was removed from the copy. */
  removed_snapshots: number;
  removed_objects: number;
  /** Snapshots left out because their files are damaged or missing in the vault. */
  problems: string[];
  /** Whether the copy now holds every snapshot. */
  complete: boolean;
  dry_run: boolean;
};

/** A copy the vault made, and how it stands now. */
export type CopyStatus = {
  path: string;
  /** The vault copied: its id, and where it was. */
  vault: string;
  from: string;
  /** When the latest copy started. */
  started: Timestamp;
  /** When the latest copy finished; `None` while one runs, or after one was stopped. */
  finished: Timestamp | null;
  /** When a copy last finished with every snapshot: the copy holds the vault as it was then. */
  last_complete: Timestamp | null;
  snapshots: number;
  objects: number;
  bytes: number;
  problems?: string[];
  /**
   * A hash of what the copy held besides stored files (snapshots, exports, labels, the
   * vault's other records) when the latest copy finished: one that changed since was written
   * to.
   */
  contents?: Hash | null;
  /** Whether the copy is there now (its disk mounted, its share reachable). */
  available: boolean;
  /** Whether it holds every export's latest snapshot, when available. */
  up_to_date: boolean | null;
};

/**
 * A name given to a snapshot (`pull --label "before NYE"`). Labels are unique in a vault (any
 * case), stand in for the snapshot's id wherever one is asked for, and keep the snapshot from
 * being pruned or collected.
 */
export type SnapshotLabel = {
  name: string;
  snapshot: Hash;
  created: Timestamp;
};

/** An export in the vault, for listings. */
export type ExportListing = {
  id: string;
  name: string;
  created: Timestamp;
  updated: Timestamp;
  /** Its snapshots, back from the latest through first parents. */
  snapshots: number;
  /** The latest snapshot. */
  head: SnapshotInfo | null;
  /** Drives linked to it, by name. */
  drives: string[];
};

export type ServeReport = {
  /** Computers that fetched. */
  peers: number;
  files: number;
  bytes: number;
};

export type FetchReport = {
  /**
   * Where it was fetched from: the other computer's key, shortened, or a plugin's vault
   * destination (`<plugin>:<destination>`).
   */
  peer: string;
  exports: FetchedExport[];
  snapshots: number;
  /** Stored files copied, and the vault had already. */
  files: number;
  bytes: number;
  present: number;
  dry_run: boolean;
};

export type FetchedExport = {
  /** Its name in this vault. */
  name: string;
  /** Its name on the other computer, when that was taken here. */
  was?: string | null;
  id: string;
  /** The other computer's latest snapshot. */
  head: Hash | null;
  outcome: ExportOutcome;
};

export type ExportOutcome =
  /** This vault didn't have it. */
  | "added"
  /** It moved to the other computer's newer latest snapshot. */
  | "updated"
  /** This vault was as new, or newer. */
  | "up_to_date"
  /** Both changed: this vault keeps its latest, and has the other's beside it. */
  | "diverged"
  /**
   * The other computer's latest snapshot couldn't be had (removed there during the fetch, or
   * missing from its vault): the export is left as it was.
   */
  | "unavailable";

export type EditPlan = {
  drive: string;
  root: string;
  /** One line per edit. */
  changes: string[];
  playlists_created: string[];
  playlists_deleted: string[];
  playlists_changed: PlaylistChange[];
  tracks_changed: number;
  tracks_removed: TrackRef[];
  history_removed: number;
  /** Files to delete (removed tracks' audio, analysis and artwork), as drive keys. */
  files: string[];
  /** Those of `files` the undo copy leaves out (see [`Edit::DeleteWithoutUndoCopy`]). */
  without_undo_copy?: string[];
  bytes: number;
  /** `export.pdb` and/or `exportLibrary.db`. */
  databases: string[];
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
  /**
   * The edits as the drive's journal records them (tracks named by file), which applying it
   * records there, unless it was planned with `no_journal`.
   */
  recorded: EditOutput[];
  /**
   * OneLibrary, beside `export.pdb`, changes. The counts above are `export.pdb`'s, so they
   * leave out edits only OneLibrary lacks, as after rekordbox exported over it alone.
   */
  onelibrary_changes: boolean;
};

/** A playlist whose contents change. */
export type PlaylistChange = {
  path: string;
  before: number;
  after: number;
  added: number;
  removed: number;
  /** Same tracks, different order. */
  reordered: boolean;
};

export type EditReport = {
  changes: number;
  databases: string[];
  files_deleted: number;
  freed_bytes: number;
  undo_copy: string | null;
  fingerprint: Hash | null;
  warnings: string[];
};

/** The recorded edits clearing the journal would forget. */
export type ClearEditsPlan = {
  drive: string;
  root: string;
  entries: JournalEntry[];
};

export type ClearedEdits = {
  removed: number;
};

export type SmartPlaylists = {
  playlists: SmartPlaylist[];
};

export type SmartPlaylist = {
  /** Where the playlist goes on a drive, e.g. `Smart/Peak time`. */
  path: string;
  /** See [`crate::query`]. */
  filter: string;
  sort?: string | null;
  limit?: number | null;
  /**
   * The exports it's limited to, by an export's id or one of its drives' (any clone of that
   * drive's export takes it, as clones are kept identical); every drive when empty.
   */
  drives?: string[];
};

export type RelocatePlan = {
  drive: string;
  root: string;
  /** Tracks pointed at their file where it is on the drive. */
  repointed: Relocation[];
  /** Tracks whose file is copied to the path they have. */
  copied: Relocation[];
  ambiguous: Ambiguous[];
  /** Tracks whose files of their name are none of them as long as the track: none picked. */
  unfit: Ambiguous[];
  /** Missing tracks with no file of their name. */
  not_found: TrackRef[];
  /** Audio copied onto the drive. */
  copy_bytes: number;
  /** Space needed for that, the undo copy and the new databases. */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
};

export type Relocation = {
  track: TrackRef;
  file: RelocateCandidate;
};

/** A file a missing track could be. */
export type RelocateCandidate = {
  /** A key on the drive, or a path on this computer. */
  path: string;
  on_drive: boolean;
  size: number;
  /** Seconds, when its headers say. */
  duration_secs: number | null;
};

/** A track and every file of its name found for it, none picked. */
export type Ambiguous = {
  track: TrackRef;
  candidates: RelocateCandidate[];
};

export type UpgradePlan = {
  drive: string;
  root: string;
  upgrades: Upgrade[];
  not_upgraded: NotUpgraded[];
  /** Lossy tracks with no lossless file of their recording in the folders. */
  unmatched: number;
  /** Lossy files deleted (with `remove_old`), as keys. */
  removed: string[];
  copy_bytes: number;
  /** Space for the copies, the undo copy and the new databases. */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
};

/** A track pointed at a lossless file of its recording. */
export type Upgrade = {
  track: TrackRef;
  /** The lossless file found, on this computer. */
  file: string;
  /** Where it goes on the drive (a key): beside the track's file. */
  to: string;
  size: number;
  /** How much later its cues and beat grid fall in the new file (ms; earlier when negative). */
  shift_ms: number;
  /** The file is on the drive already (left by an upgrade since undone): it isn't copied. */
  on_drive: boolean;
};

/** A track with a lossless file of its recording that isn't upgraded, and why. */
export type NotUpgraded = {
  track: TrackRef;
  file: string;
  why: string;
};

export type PackPlan = {
  source: string;
  target: string;
  target_root: string;
  playlists: string[];
  tracks: number;
  /** Size of the packed library's files. */
  library_bytes: number;
  copies: FileCopy[];
  copy_bytes: number;
  /** Files on the target the packed library doesn't use. */
  deletes: FileCopy[];
  delete_bytes: number;
  unchanged: number;
  /** The target holds a library that isn't an earlier pack of this source. */
  replaces_export: boolean;
  /** What the target holds that only it has: saved in the vault before packing. */
  unsaved: Unsaved | null;
  /** Tracks the players can't play, packed as copies they can. */
  transcodes: PackTranscode[];
  /** About how much the copies to make take (not those current already). */
  transcode_bytes: number;
  /** The copies' players and how they're made, as the target will remember them. */
  transcode: TranscodeOutput | null;
  /** Tracks none of the players play that the pack leaves as they are. */
  unplayable: PackUnplayable[];
  /**
   * Space the pack needs on the target: the files it copies, the copies it makes, its new
   * databases and the undo copy of what it replaces.
   */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
};

/** A file a write copies or removes. */
export type FileCopy = {
  path: string;
  size: number;
};

/**
 * What the target holds that packing would replace and that nothing else keeps: it is saved in
 * the vault first, as `sync` saves a drive back from a set before overwriting it.
 */
export type Unsaved = {
  /** History lists players recorded that the packed library won't have. */
  history_lists: string[];
  /**
   * The drive changed since it was last written this way (packed from this source, or exported
   * from the collection): memory cues, TAG LIST playlists or history lists players saved, or
   * edits.
   */
  changed: boolean;
  /**
   * Its OneLibrary database can't be read, so history lists players that read only OneLibrary
   * recorded there can't be told apart: it's kept whole.
   */
  unreadable_onelibrary: boolean;
};

/** A track packed as a copy its players play. */
export type PackTranscode = {
  track: TrackRef;
  /** The source's audio file and the copy's, as keys. */
  from: string;
  to: string;
  /** The players that don't play the source, and why. */
  why: string;
  /** What the copy is (`aiff-48000-24-tpdf-v1`): container, rate, depth, dither, version. */
  recipe: string;
  /** The copy's size: estimated, or what it is when `current`. */
  size: number;
  /** A copy of the same audio by the same recipe is on the target already, and stays. */
  current: boolean;
};

/**
 * One change to a drive's export. Playlists are given as paths (`Folder/Name`) or unique
 * names; positions in a playlist count from 1.
 */
export type EditOutput =
  /**
   * Create a playlist (or folder) at `path`, creating missing folders above it. Nothing
   * happens if it exists already.
   */
  | {
    op: "create_playlist";
    path: string;
    folder: boolean;
  }
  | {
    op: "rename_playlist";
    playlist: string;
    name: string;
  }
  /**
   * Move a playlist or folder into folder `into` (the top level when absent or empty), at
   * `position` among its new siblings (the end when absent).
   */
  | {
    op: "move_playlist";
    playlist: string;
    into: string | null;
    position: number | null;
  }
  /**
   * Delete a playlist, or a folder with everything in it. Tracks stay in the library unless
   * `with_tracks`: then tracks no playlist outside it (and no history list) uses go too, with
   * their files, as when removing a guest's playlist after a back-to-back set.
   */
  | {
    op: "delete_playlist";
    playlist: string;
    with_tracks?: boolean;
  }
  /**
   * Add tracks at `position` (the end when absent). Tracks already in the playlist are left
   * out unless `allow_repeats`.
   */
  | {
    op: "add_tracks";
    playlist: string;
    tracks: TrackSelector;
    position: number | null;
    /** Order the added tracks (see [`query::parse_sort`]). */
    sort: string | null;
    allow_repeats: boolean;
  }
  /** Remove every entry of the selected tracks and/or the entries at `positions`. */
  | {
    op: "remove_tracks";
    playlist: string;
    tracks: TrackSelector | null;
    positions: number[];
  }
  /** Move the entries at `positions` (kept in their order) so the first lands at `to`. */
  | {
    op: "move_tracks";
    playlist: string;
    positions: number[];
    to: number;
  }
  /**
   * Make a playlist hold exactly the selected tracks (a query or filter may select none),
   * optionally sorted and limited. With `create`, the playlist at exactly that path, made if
   * missing. Rule-based playlists use this.
   */
  | {
    op: "set_tracks";
    playlist: string;
    tracks: TrackSelector;
    sort: string | null;
    limit: number | null;
    create: boolean;
  }
  /**
   * Make a playlist's entries exactly these audio files (device paths) in this order, repeats
   * and all; none empties it. With `create`, the playlist at exactly that path, made (with
   * missing folders above it) if missing. Imported tracklists are made this way. The journal
   * records these edits this way: filling a playlist (`SetTracks`), ordering it for mixing
   * (`PlanSet`), and removing or moving entries whose files have other entries in it too.
   */
  | {
    op: "set_entries";
    playlist: string;
    paths: string[];
    create?: boolean;
  }
  /** Reorder a playlist (see [`query::parse_sort`]). */
  | {
    op: "sort_playlist";
    playlist: string;
    by: string;
  }
  /**
   * Drop repeated entries (the first stays); with `recordings`, also other copies of the same
   * recording (artist, title and duration).
   */
  | {
    op: "dedupe";
    playlist: string;
    recordings: boolean;
  }
  /**
   * Order a playlist for mixing (see [`harmony::order_set`], with how sure each key is from
   * the keys an analyzer heard already, see [`crate::sound::key_confidences`]): in place, or
   * into a new playlist at `into`.
   */
  | {
    op: "plan_set";
    playlist: string;
    start: TrackSelector | null;
    into: string | null;
  }
  | {
    op: "edit_tracks";
    tracks: TrackSelector;
    fields: TrackFields;
  }
  /**
   * Delete tracks with their playlist and history entries, and (unless `keep_files`) their
   * audio, analysis and artwork files when no other track uses them. A track goes with every
   * row of its audio file, in each database; a path may name one only the drive's other
   * database lists (OneLibrary, drifted from `export.pdb`), which is deleted there.
   */
  | {
    op: "delete_tracks";
    tracks: TrackSelector;
    keep_files: boolean;
  }
  /**
   * Delete tracks as `delete_tracks` does, leaving their files out of the undo copy: for tracks
   * rekordbox's next export puts back, whose copies would only fill the drive. Undoing brings
   * the tracks back without their files, until that export. Only a plugin with the
   * `library:delete-without-undo-copy` capability can ask for it: `edit.plan` refuses it.
   */
  | {
    op: "delete_without_undo_copy";
    tracks: TrackSelector;
  }
  /**
   * Replace one copy of a recording with another: playlist and history entries (and My Tags)
   * move to `keep`, then `duplicate` is deleted unless `keep_duplicate`.
   */
  | {
    op: "replace_track";
    duplicate: TrackSelector;
    keep: TrackSelector;
    keep_duplicate: boolean;
  }
  /**
   * Point one track at another audio file on the drive (a device path), as when its file was
   * moved or renamed: in both databases and in the analysis files that record it. With `file`,
   * the file is another encoding of the recording (a lossless copy of an MP3): the rows take
   * its format, size, sample rate, bit depth and bit rate, and with `shift_ms` its cues and
   * beat grid move by that much, for audio that starts at another point.
   */
  | {
    op: "set_path";
    track: TrackSelector;
    path: string;
    file?: AudioFile | null;
    shift_ms?: number;
  }
  /** Delete history lists (what players recorded) by name, or all of them. */
  | {
    op: "delete_history";
    names: string[];
    all: boolean;
  }
  /**
   * Delete history lists, each the one with exactly its name and entries. The journal records
   * deleting history lists this way, so a replay leaves lists players recorded since, under a
   * reused name too.
   */
  | {
    op: "delete_history_lists";
    lists: HistoryListName[];
  }
  /**
   * A My Tag edit (see [`crate::tags`]), its tracks named by file. `tags` edits are recorded
   * this way too.
   */
  | ({
    op: "my_tag";
  } & ({
    action: "add";
    tag: string;
    tracks: string[];
  } | {
    action: "remove";
    tag: string;
    tracks: string[];
  } | {
    action: "rename";
    tag: string;
    to: string;
  } | {
    action: "delete";
    tag: string;
  }))
  /**
   * A cue edit (see [`crate::cue_edit`]) on the tracks of these audio files (device paths).
   * `cues` edits are recorded this way too.
   */
  | {
    op: "cues";
    tracks: string[];
    change: CueChange;
  }
  /**
   * Give tracks this artwork, scaled to the sizes players show (see [`crate::artwork`]). The
   * journal records the tracks by file and the image as staged on the drive.
   */
  | {
    op: "set_artwork";
    tracks: TrackSelector;
    image: ImageSource;
  }
  /**
   * Write a beat grid, phrases or a waveform into the analysis files of the track of this
   * audio file (a device path, see [`crate::analysis_edit`]). Planned, a grid brings the
   * track's BPM with it (an `edit_tracks`); the journal records a waveform as staged on the
   * drive.
   */
  | {
    op: "set_analysis";
    track: string;
    /** The beat grid: each beat's number in its bar (1-4), the tempo there and its time. */
    beats?: Beat[] | null;
    /** The phrases, named as the track's mood names them. */
    phrases?: SongStructure | null;
    waveform?: WaveSource | null;
  };

/** A track none of the players play that packing leaves as it is. */
export type PackUnplayable = {
  track: TrackRef;
  why: string;
};

export type PackReport = {
  copied: number;
  copied_bytes: number;
  /** Copies made for the players (see [`PackPlan::transcodes`]). */
  transcoded: number;
  deleted: number;
  deleted_bytes: number;
  fingerprint: Hash | null;
  /** The target's state, saved in the vault before packing (see [`PackPlan::unsaved`]). */
  saved: SnapshotInfo | null;
  /**
   * The undo copy of what the pack replaced: `locallibrary undo` puts its databases, analysis and
   * artwork back. Tracks the pack removed have no audio in it (their audio is on the source),
   * so taking back a pack that removed tracks needs `--force` (and leaves them without audio)
   * or packing again with the old selection.
   */
  undo_copy: string | null;
};

/** A drive's My Tags, from both databases. */
export type MyTags = {
  drive: string;
  /** The databases read. */
  sources: Source[];
  /** In display order: the first source's order, then anything only the other one has. */
  categories: MyTagCategory[];
  /** Where `exportExt.pdb` and `exportLibrary.db` disagree. */
  differences: string[];
  warnings: string[];
};

export type MyTagCategory = {
  name: string;
  /** The databases that have it. */
  sources: Source[];
  tags: TagInfo[];
};

export type TagInfo = {
  name: string;
  /** `Category/Tag`. */
  path: string;
  sources: Source[];
  /**
   * Tracks carrying it in either database, with [`Device::library`]'s ids (or, for a track
   * only OneLibrary lists, OneLibrary's).
   */
  tracks: TrackRef[];
};

export type TagPlan = {
  drive: string;
  root: string;
  /** `add`, `remove`, `rename` or `delete`. */
  action: string;
  /** The category or tag edited (as the drive spells it, if it has it). */
  tag: string;
  /** The new name, for a rename. */
  to: string | null;
  created: Created[];
  /** Tracks that gain (`add`) or lose (`remove`, `delete`) the tag. */
  tracks: TrackRef[];
  /** Selected tracks that already have (`add`) or don't have (`remove`) the tag. */
  unchanged: number;
  /** The databases the edit changes. */
  databases: Source[];
  warnings: string[];
};

export type TagReport = {
  /** The databases written. */
  databases: Source[];
  tracks_changed: number;
  undo_copy: string | null;
  fingerprint: Hash | null;
};

/** A drive track's cues. */
export type TrackCues = {
  track: TrackRef;
  bpm: number;
  cues: CueInfo[];
  /** How many cue rows OneLibrary (`exportLibrary.db`) has for the track, if it lists it. */
  onelibrary_cues: number | null;
  warnings: string[];
};

/** A cue as shown to people. */
export type CueInfo = {
  /** `A`-`H`; `None` for memory cues. */
  hot_cue: string | null;
  start_ms: number;
  /** Where the loop ends, for loops. */
  end_ms: number | null;
  /** The beat of the grid the cue sits on (counting from 1), if it's on one. */
  beat: number | null;
  /** A quantised loop's length in beats: `"8"`, `"1/2"`. */
  loop_beats: string | null;
  name: string;
  /** `#rrggbb` for a hot cue with a palette colour, a colour name (`red`) for a memory cue. */
  color: string | null;
  active_loop: boolean;
};

export type CuePlan = {
  drive: string;
  root: string;
  /** Tracks whose cues change. */
  tracks: TrackCueChange[];
  /** Space needed for the undo copy and the rewritten files. */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
};

export type TrackCueChange = {
  track: TrackRef;
  before: CueInfo[];
  after: CueInfo[];
  /** Analysis files that change, as drive keys. */
  files: string[];
  /** Whether the track's rows in `exportLibrary.db` change too. */
  onelibrary: boolean;
};

export type CueReport = {
  tracks_changed: number;
  /** For an edit of rekordbox's collection: whether it was written or is waiting. */
  collection?: CollectionWrite | null;
  files_written: string[];
  onelibrary: CueRowChanges | null;
  undo_copy: string | null;
  fingerprint: Hash | null;
};

/** What came of writing the collection. */
export type CollectionWrite = {
  /** Edits written now, whole or in part (see `held`). */
  written: number;
  /** Tracks whose cues were written now. */
  tracks: number;
  /** Edits still waiting to be written, held ones included. */
  waiting: number;
  /** Why they're waiting. */
  why?: string | null;
  /** Each track held back and not written, as `edit on track: why`. */
  held?: string[];
  /** `localUpdateCount` before and after the write. */
  count?: [number, number] | null;
  /** The backup taken right before it. */
  backup?: string | null;
  /** Tracks an undo left as they are. */
  warnings?: string[];
};

/** What [`OneLibrary::replace_cues`] did. */
export type CueRowChanges = {
  /** Rows changed in place. */
  updated: number;
  /** Rows added. */
  added: number;
  /** Rows removed. */
  removed: number;
  /** Hot cue bank list entries that pointed at removed cues. */
  bank_list_entries_removed: number;
};

export type PlaylistRestorePreview = {
  source: RestoreSource;
  /** The playlist or folder's path, as the source has it (and as it will be on the drive). */
  path: string;
  folder: boolean;
  /** Playlists restored: one, or every playlist in the folder. */
  playlists: number;
  /** Entries put back. */
  entries: number;
  /** Entries left out because their track isn't on the drive any more. */
  missing: MissingEntry[];
  /** Playlists in the folder on the drive that the source doesn't have: left as they are. */
  untouched: string[];
  plan: EditPlan;
};

/** Where the restored playlist comes from. */
export type RestoreSource = {
  kind: "snapshot";
  snapshot: SnapshotInfo;
  export: string | null;
} | {
  kind: "undo_copy";
  undo_copy: UndoCopyInfo;
};

/** An entry the source has whose track isn't on the drive any more. */
export type MissingEntry = {
  /** The playlist's path. */
  playlist: string;
  /** Its position in the source playlist, from 1. */
  position: number;
  /** `Artist - Title`. */
  track: string;
  /** The audio file, as the database lists it. */
  file: string;
};

/** One known setting: where it's stored and the values it takes. */
export type SettingDef = {
  /** The setting's key, such as `auto_cue`. */
  key: string;
  /** The setting's name as rekordbox shows it. */
  label: string;
  /** The group it belongs to. */
  category: SettingCategory;
  /** The file it's in. */
  file: SettingsFile;
  /** The values it takes. */
  choices: Choice[];
  /** The id of rekordbox's default choice. */
  default: string;
};

/** The group a setting belongs to. */
export type SettingCategory =
  /** How a player plays and cues tracks. */
  | "player"
  /** A player's screens, lights and language, and how waveforms and keys show. */
  | "display"
  /** Mixer settings. */
  | "mixer";

/** Which of the four settings files. */
export type SettingsFile =
  /** `MYSETTING.DAT`: player settings. */
  | "my_setting"
  /** `MYSETTING2.DAT`: newer player settings. */
  | "my_setting2"
  /** `DJMMYSETTING.DAT`: mixer settings. */
  | "djm_my_setting"
  /** `DEVSETTING.DAT`: waveform and key display. */
  | "dev_setting";

/** One value a setting takes. */
export type Choice = {
  /** The value's id, such as `on` or `-36db`. */
  id: string;
  /** The value as rekordbox shows it. */
  label: string;
};

export type SettingsProfile = {
  /** Applied to every drive. */
  base: { [key: string]: string };
  /** Per-drive deviations, keyed by drive id. */
  drives: { [key: string]: DriveOverrides };
};

export type DriveOverrides = {
  /** Drive name when the override was last edited (for display only). */
  name: string;
  values: { [key: string]: string };
};

export type DriveSettingsView = {
  drive: string;
  id: string | null;
  current: SettingsSnapshot;
  drift: Drift[];
};

/** The settings read from a set of settings files. */
export type SettingsSnapshot = {
  /** Each setting's value by key, for every setting in the files that were read. */
  values: { [key: string]: SettingValue };
  /** The settings files that aren't there. */
  missing_files: SettingsFile[];
  /**
   * What's wrong with files that were there, for a person to read: a checksum that doesn't
   * match, or a file that couldn't be read.
   */
  problems: string[];
  /**
   * Bytes outside every known setting that differ from what rekordbox 6 writes: settings newer
   * rekordbox versions added (rekordbox 7.2 writes six). Preserved by `apply`, but not managed
   * by profiles until their meaning is known.
   */
  undecoded: UndecodedByte[];
};

/**
 * A setting's value as read from a file. In JSON, a choice id as a string, or an unknown byte as
 * a number.
 */
export type SettingValue =
  /** One of the setting's choices, by id. */
  | string
  /** A byte value not in the schema (newer firmware?). Preserved untouched. */
  | number;

/** A data byte of a settings file that no known setting covers. */
export type UndecodedByte = {
  /** The file the byte is in. */
  file: SettingsFile;
  /** Offset in the file's data section (after the 104-byte header). */
  offset: number;
  /** The byte in the file. */
  value: number;
  /** What rekordbox 6 writes there. */
  expected: number;
};

/** How a drive's current settings deviate from what the profile wants. */
export type Drift = {
  key: string;
  expected: string;
  actual: SettingValue | null;
  /** Whether the expectation comes from a per-drive override. */
  overridden: boolean;
};

/** What writing the profile would change on each drive. */
export type SettingsApplyPlan = {
  targets: DriveSettingsPlan[];
};

export type DriveSettingsPlan = {
  drive: string;
  root: string;
  changes: ApplyReport;
};

/** What applying a set of values to a set of settings files changes. */
export type ApplyReport = {
  /** The settings that change. A file that's created lists every value given for it. */
  changes: SettingChange[];
  /**
   * The files that get new bytes, created ones included. A file can be here with no changes
   * when only its checksum was repaired.
   */
  files_written: SettingsFile[];
  /** The files that didn't exist and are created. */
  files_created: SettingsFile[];
  /**
   * Whether nothing was written: the report says what would change. [`changes`] leaves it
   * `false` for the caller to set.
   */
  dry_run: boolean;
};

/** One setting that applying a set of values changes or sets for the first time. */
export type SettingChange = {
  /** The setting's key. */
  key: string;
  /** The file the setting is in. */
  file: SettingsFile;
  /** `None` when the file did not exist yet. */
  from: SettingValue | null;
  /** The new value's choice id. */
  to: string;
};

/** One drive's part of a settings write: its report, or why it failed (the others carry on). */
export type DriveSettingsResult = {
  drive: string;
  root: string;
  report: ApplyReport | null;
  error: TargetError | null;
};

/**
 * What importing a drive's settings, or rekordbox's, would make of the profile's base. (For
 * the My Settings an account published, see [`SettingsImportPlan`].)
 */
export type ImportSettingsPlan = {
  /** The drive, or `rekordbox on this computer`. */
  from: string;
  /** The values read. */
  values: number;
  changes: BaseChange[];
};

/** One setting in the settings profile's base, before and after importing. */
export type BaseChange = {
  key: string;
  /** `None`: not set. */
  from: string | null;
  to: string | null;
};

/**
 * What [`export`] writes and [`merge`] reads. Each section is as the vault keeps it, with empty
 * maps and lists left out.
 */
export type SettingsExport = {
  /** The file's format, [`VERSION`]. */
  version: number;
  /** The My Settings profile: `base`, and per-drive `drives` overrides by drive id. */
  my_settings: { [key: string]: unknown };
  /** The player models `check` uses: `default`, and `exports`' own by export id. */
  players: { [key: string]: unknown };
  /**
   * The profile's preferences: its sections, precision, pinned and hidden tracks, hidden
   * artists, genre spellings and headline.
   */
  profile: { [key: string]: unknown };
  /**
   * The player's preferences ([`PlayerPrefs`]): its theme, colours, icons, columns, sort,
   * visualiser and playback modes.
   */
  player: { [key: string]: unknown };
  /** What's set for identifying mixes ([`MixPrefs`]): the largest fingerprint index kept. */
  mix: { [key: string]: unknown };
  /**
   * What's set for the vault ([`VaultPrefs`]): whether a pull makes copy-on-write copies of
   * rekordbox's collection.
   */
  vault: { [key: string]: unknown };
  /**
   * The host's settings for plugins: which analyzer each field role is read from, when a
   * provider's candidate is picked, and whether each check runs.
   */
  plugin_host: { [key: string]: unknown };
  /** Each plugin's own settings by its id, those that follow the user to another computer. */
  plugins: { [key: string]: unknown };
  /**
   * The keys set in the player ([`Keybinds`], `keybinds.json`), without when they last changed
   * here.
   */
  keybinds: { [key: string]: unknown };
};

/**
 * What importing a settings file would change: the file's values missing here (added), and
 * those that differ (kept as they are here, or with `replace` taken from the file).
 */
export type ImportSettingsFilePlan = {
  file: string;
  changes: SettingsFileChange[];
  /** The file's values that are as they are here already. */
  unchanged: number;
};

/** One of the file's values that isn't as it is here. */
export type SettingsFileChange = {
  /** The section, then each key down to the value: `["plugins", "sound", "services.watch"]`. */
  path: string[];
  action: SettingsFileAction;
  /** The value here (`None`: not set). */
  current: unknown;
  /** The file's value; for names added to a list, the names it adds. */
  imported: unknown;
};

/** What importing does with one of the file's values. */
export type SettingsFileAction =
  /** It's missing here, or adds names to a list: it's added. */
  | "add"
  /** It differs, and the one here stays. */
  | "keep"
  /** It differs, and the file's takes its place (`replace`). */
  | "replace";

/** One answer for `One`, a list in the order asked for `Many`. */
export type OneOrMany_for_ArtworkImage = (ArtworkImage | null) | TrackArtwork_for_ArtworkImage[];

export type ArtworkImage = {
  mime: string;
  base64: string;
};

/** A track's artwork in a batch: `image` is `None` when it has none. */
export type TrackArtwork_for_ArtworkImage = {
  track: number;
  image: ArtworkImage | null;
};

/** One answer for `One`, a list in the order asked for `Many`. */
export type OneOrMany_for_ArtworkFile = (ArtworkFile | null) | TrackArtwork_for_ArtworkFile[];

/** A track's artwork file, for a webview to load directly. */
export type ArtworkFile = {
  /** Absolute, with symlinks resolved, and inside the drive. */
  path: string;
  mime: string;
};

/** A track's artwork in a batch: `image` is `None` when it has none. */
export type TrackArtwork_for_ArtworkFile = {
  track: number;
  image: ArtworkFile | null;
};

export type AutoArtworkPlan = {
  found: AutoArtworkItem[];
  not_found: TrackRef[];
};

export type AutoArtworkItem = {
  track: TrackRef;
  /** `embedded` or the image file's key. */
  source: string;
};

export type ArtworkReport = {
  tracks_updated: number;
  artwork_rows_added: number;
  files_written: string[];
  undo_copy: string | null;
  fingerprint: Hash | null;
};

/** What embedding art in files would rewrite. */
export type EmbedPlan = {
  image: string;
  files: EmbedTarget[];
  /** Files left alone, and why (on a rekordbox export, missing...). */
  skipped: Skip[];
  /** Kept in the vault before they're rewritten, so `art unembed` can put them back. */
  undo_copy_bytes: number;
};

/** A file art would be embedded in. */
export type EmbedTarget = {
  path: string;
  size: number;
  /** It has a front cover already, which is replaced. */
  replaces_art: boolean;
};

export type Skip = [path: string, reason: string];

/** What embedding art into files did. */
export type EmbedReport = {
  embedded: string[];
  failed: Failure[];
  /** The copies of the files as they were (see [`restore_embedded`]). */
  undo_copy: string | null;
};

export type Failure = [path: string, error: string];

/** What taking embedded art back out would do. */
export type UnembedPlan = {
  undo_copy: EmbedUndoCopy;
  /** Files put back as they were. */
  restored: string[];
  /** Files changed since the art went in (or gone): left as they are. */
  skipped: Skip[];
};

/**
 * Copies of the audio files one embed rewrote, as they were, kept in the vault
 * (`embed-undo-copies/<id>/`) so [`restore_embedded`] can put them back.
 */
export type EmbedUndoCopy = {
  id: string;
  created: Timestamp;
  /** The image that went in. */
  image: string;
  files: EmbeddedFile[];
};

/** What taking embedded art back out did. */
export type UnembedReport = {
  undo_copy: string;
  restored: string[];
  /** Files changed since (or gone), left as they are. */
  skipped: Skip[];
};

export type ExportReport = {
  format: ExportFormat;
  files: ExportedFile[];
};

export type ExportedFile = {
  path: string;
  /** The playlist (or history list, or library) it holds. */
  name: string;
  tracks: number;
};

export type DoctorReport = {
  drive: string;
  root: string;
  tracks: number;
  /** Each section is `None` when it wasn't run (see [`DoctorOptions::only`]). */
  duplicates: DuplicateGroup[] | null;
  missing: BrokenTrack[] | null;
  /** `None` also when OneLibrary can't be read (then what it references is unknown). */
  orphans: OrphanFile[] | null;
  /** Tracks in no playlist. */
  unfiled: TrackRef[] | null;
  /** How `export.pdb` and OneLibrary differ (`None` also on a drive with only one of them). */
  drift: LibraryDrift | null;
  large_files: LargeFile[] | null;
  /** Audio files cut short or that don't decode (with [`DoctorOptions::audio`]). */
  audio: AudioReport | null;
  /**
   * What an analysis of the audio says about stored tempos, keys and levels (with
   * [`DoctorOptions::analyze`]). Opinions to look into, not problems.
   */
  analysis: AnalysisReport | null;
  /** How players get on with the drive's disk, when it is a mounted volume's root. */
  compatibility: Compatibility | null;
  /** The volume's file system as the OS names it. */
  file_system: string | null;
  /** What plugins' checks found, each named `<plugin>.<check>`. */
  checks: CheckItem[] | null;
  warnings: string[];
};

export type DuplicateGroup = {
  reasons: DuplicateReason[];
  /** Suggested keeper first. */
  tracks: DuplicateTrack[];
  /**
   * Id of the suggested keeper: the best audio (lossless over lossy, then the higher bitrate,
   * sample rate and bit depth), then the most cues, playlists and history lists, then the
   * earliest date added.
   */
  keep: number;
  /** What put the keeper ahead of the next copy (`lossless over lossy`, `320 kbps over 192`). */
  keep_reason: string;
};

/** Why tracks are considered the same recording. */
export type DuplicateReason =
  /** Several database rows for one audio file. */
  | "same_file"
  /** Different files with identical audio (with `hash_audio`). */
  | "same_audio"
  /**
   * The same recording in another file or encoding (with `by_sound`): their fingerprints line
   * up over most of both, and their lengths agree (an extended mix and its radio edit share
   * most of their audio, but not their length).
   */
  | "same_recording"
  /** rekordbox Sync Manager copies: `Name-1.mp3` or `Name (1).mp3` next to `Name.mp3`, same size. */
  | "sync_manager_copy"
  /** Same artist, title and duration. */
  | "same_metadata";

export type DuplicateTrack = {
  track: TrackRef;
  /** Playlists the track is in. */
  playlists: number;
  /** History lists (what players recorded) the track is in. */
  history: number;
  /** Hot cues, memory cues and loops in its analysis files. */
  cues: number;
  play_count: number;
  /** FLAC, WAV, AIFF or Apple Lossless. */
  lossless: boolean;
  bitrate: number;
  sample_rate: number;
  bit_depth: number;
  file_size: number;
  date_added: string;
};

export type BrokenTrack = {
  track: TrackRef;
  problem: DoctorProblem;
  /** The file concerned, as a drive key. */
  path: string;
  detail: string | null;
  /** The database listing the track: `device_library` (`export.pdb`) or `onelibrary`. */
  database: string;
};

export type DoctorProblem =
  /** The audio file isn't on the drive. */
  | "missing_audio"
  /** The database's path for it leaves the drive. */
  | "unsafe_path"
  /**
   * The audio file is smaller than the database recorded, and its audio stops before its
   * length: a copy cut short.
   */
  | "truncated"
  /** The analysis file (`.DAT`: beat grid, cues, waveform) isn't on the drive. */
  | "missing_analysis"
  /** The artwork image isn't on the drive. */
  | "missing_artwork"
  /**
   * The analysis files are outside rekordbox's folder for the track's audio file (as after a
   * file was moved by an older version), so players that read only export.pdb (an XDJ-RX3)
   * show no waveform, beat grid or cues. `locallibrary doctor --fix-analysis` moves them.
   */
  | "analysis_elsewhere"
  /**
   * The track has no analysis (its audio is on the drive, its `analyze_path` empty): it was
   * exported without being analysed, so no player shows a waveform, beat grid or cues for it
   * until rekordbox analyses it and it's exported again. Not a problem by itself.
   */
  | "not_analysed";

export type OrphanFile = {
  /** Drive key. */
  path: string;
  size: number;
  class: FileClass;
};

export type LargeFile = {
  path: string;
  size: number;
  /** The track using it, if any. */
  track: TrackRef | null;
};

export type AudioReport = {
  /** Audio files opened. */
  checked: number;
  problems: AudioFinding[];
};

/** A track whose audio file has a problem. */
export type AudioFinding = {
  track: TrackRef;
  problem: AudioProblem;
};

/** What's wrong with an audio file. */
export type AudioProblem =
  /** It doesn't open as audio, or there's no decoder for it. */
  | {
    kind: "unreadable";
    error: string;
  }
  /**
   * Its audio stops before the length the database (or its own header) gives: a copy cut
   * short, most likely.
   */
  | {
    kind: "truncated";
    ends_secs: number;
    expected_secs: number;
  }
  /** Its last seconds don't decode. */
  | {
    kind: "undecodable";
    error: string;
  }
  /** Its header gives a different length from the database's (a replaced file?). */
  | {
    kind: "length_differs";
    file_secs: number;
    expected_secs: number;
  };

/**
 * Tracks whose stored tempo or key the estimates question, and tracks whose level may be a
 * problem.
 */
export type AnalysisReport = {
  /** Tracks with an analysis (kept from before, or new). */
  analyzed: number;
  /** Analysed just now (the rest were kept from before). */
  decoded: number;
  /** Tracks whose audio couldn't be analysed. */
  failed: TrackFailure[];
  tempo: TempoFinding[];
  key: KeyFinding[];
  loudness: LoudnessFinding[];
  /** The median integrated loudness of the analysed tracks (LUFS). */
  median_lufs: number | null;
};

export type TrackFailure = [track: TrackRef, error: string];

/** A track whose stored tempo the estimate doesn't agree with. */
export type TempoFinding = {
  track: TrackRef;
  /** The library's BPM. */
  stored: number;
  /** The analyzer's BPM. */
  estimate: number;
  /** 0 to 1 (none: the analyzer doesn't say). */
  confidence: number | null;
  /**
   * The stored tempo against the estimate: `half`, `double`, `two_thirds`, `three_halves` or
   * `disagrees`.
   */
  relation: TempoRelation;
  /** Which of the two the library's other tempos make more likely, if either. */
  likelier: Plausible | null;
};

/** A stored tempo against an estimate of it. */
export type TempoRelation =
  /** The two are within 4% of each other. */
  | "agrees"
  /** The stored tempo is half the estimate. */
  | "half"
  /** The stored tempo is double the estimate. */
  | "double"
  /** The stored tempo is two thirds of the estimate. */
  | "two_thirds"
  /** The stored tempo is three halves of the estimate. */
  | "three_halves"
  /** None of the other relations holds. */
  | "disagrees";

/** Which of two tempos a [`TempoPrior`] finds more likely. */
export type Plausible =
  /** The stored tempo. */
  | "stored"
  /** The estimate. */
  | "estimate";

/** A track whose stored key the estimate doesn't agree with. */
export type KeyFinding = {
  track: TrackRef;
  /** The library's key, as it stores it. */
  stored: string;
  /** The analyzer's key, as a Camelot code (`8A`). */
  estimate: string;
  /** 0 to 1 (none: the analyzer doesn't say). */
  confidence: number | null;
  /** The estimate against the stored key: `fifth`, `relative`, `parallel` or `other`. */
  relation: KeyOutcome;
};

/**
 * MIREX's key categories, from the [Audio Key Detection task](https://music-ir.org/mirex/wiki/2021:Audio_Key_Detection).
 * A fifth counts either way round, as MIREX has scored it since 2017 (mir_eval's
 * `allow_descending_fifths`, [key.py](https://github.com/mir-evaluation/mir_eval/blob/main/mir_eval/key.py)).
 */
export type KeyOutcome =
  /** The annotated key. */
  | "correct"
  /** A fifth above or below in the same mode: a neighbour on the Camelot wheel. */
  | "fifth"
  /** Major for its relative minor or back: same Camelot number. */
  | "relative"
  /** Major for minor on the same tonic. */
  | "parallel"
  /** Any other key. */
  | "other"
  /** The analyzer gave no key. */
  | "missing";

/** A track whose level may be a problem. */
export type LoudnessFinding = {
  track: TrackRef;
  problems: LoudnessProblem[];
  /** LUFS (`None` for silence). */
  integrated_lufs: number | null;
  true_peak_dbtp: number;
  clipped_runs: number;
};

/** What may be wrong with a track's level. */
export type LoudnessProblem =
  /** Its true peak is above 0 dBTP: a player's converter or a lossy encode can clip it. */
  | "over_zero"
  /** Runs of samples at full scale: clipped when it was mastered or converted. */
  | "clipped"
  /** Its integrated loudness is more than [`FAR_FROM_MEDIAN_LU`] from the library's median. */
  | "far_from_median";

export type Compatibility = {
  verdict: Verdict;
  summary: string;
  /** Equipment that can't use it (when only some can). */
  unsupported: string[];
  /** Caveats worth knowing. */
  notes: string[];
};

export type Verdict =
  | "no_players"
  /** Every rekordbox player. */
  | "all_players"
  /** Newer players only. */
  | "some_players"
  /** Untested layouts players may or may not read. */
  | "unknown";

/**
 * What a check found on one of the drives. Its `check` is `export`, `same_export`, `databases`,
 * `files`, `audio`, `loudness`, `large_files`, `interrupted`, `history`, `file_system`, `players`
 * or `formats`, or a plugin's `<plugin>.<check>`; what was found fine is `info`.
 */
export type CheckItem = {
  /** The drive it's about. */
  drive: string;
  /** How much it matters. */
  level: Level;
  /** The check that found it (`files`, a plugin's `<plugin>.<check>`). */
  check: string;
  /** What it found, in a line. */
  message: string;
  /** The tracks it's about, by id. */
  tracks?: number[];
  /** The playlist it's about, by path (`Folder/Name`). */
  playlist?: string | null;
  /** The files it's about, relative to the drive's root (`Contents/a.mp3`). */
  paths?: string[];
  /**
   * What fixes it, planned on the drive and confirmed as any plan is: a plugin's operation (its
   * check says), or one of locallibrary's own flows (pulling the drive, syncing it, fetching
   * artwork for its tracks without any).
   */
  fix?: Fix | null;
};

/** How much a finding matters, least first. */
export type Level =
  /** Worth knowing, nothing to fix (what was checked and found fine, too). */
  | "info"
  /** Worth a look: it may be a problem, or a problem for some players. */
  | "warning"
  /** Something to fix before it's used. */
  | "problem";

/**
 * What fixes a finding, planned on the drive it was found on and confirmed as any plan is: a
 * plugin's operation (what a plugin's check says), or one of the host's own flows (what its own
 * checks say), each as the sidecar's `check` answers it.
 */
export type Fix = PluginFix | HostAction;

/** The plugin operation that fixes a finding, with its params (`plugins.op.plan`). */
export type PluginFix = {
  plugin: string;
  operation: string;
  params: unknown;
};

/**
 * One of the host's own flows, started with these params filled in, and planned and confirmed as
 * when the user starts it: what a plugin may suggest (`host/notify`'s `action`), each on its own
 * contributions alone so it never starts another plugin's work, and what fixes one of the host's
 * own check findings. `pull` and `sync` are only ever the host's: no plugin suggests them.
 */
export type HostAction =
  /** Fetch cover art from its artwork providers (`locallibrary art fetch`). */
  | {
    name: "art.fetch";
    params: FetchAction;
  }
  /** Fetch tags from its metadata providers (`locallibrary track fetch`). */
  | {
    name: "track.fetch";
    params: FetchAction;
  }
  /** Export in one of its formats, to where the user picks. */
  | {
    name: "export";
    params: ExportAction;
  }
  /** Run one of its analyzers on a drive's tracks (`locallibrary analyze`). */
  | {
    name: "analyze";
    params: AnalyzeAction;
  }
  /**
   * Run one of its commands with these params, as from a menu where the user is: one planned
   * first (`"plan": true`) is planned and confirmed as any.
   */
  | {
    name: "command";
    params: CommandAction;
  }
  /** Save a drive in the vault as a snapshot (`locallibrary pull`). */
  | {
    name: "pull";
    params: DriveAction;
  }
  /** Sync a drive's export's drives plugged in from the newest of them (`locallibrary sync`). */
  | {
    name: "sync";
    params: DriveAction;
  };

/** `art.fetch`'s and `track.fetch`'s params. */
export type FetchAction = {
  /** The drive, by id or name (as events name it). */
  drive: string;
  /** Only these tracks, by id [default: every one]. */
  tracks?: number[];
  /**
   * Only this provider of the plugin's [default: each of its providers of the kind; for the
   * host's fix, every plugin's].
   */
  provider?: string | null;
};

/**
 * `export`'s params: what its exporter writes out (a drive's export, a set or a mix, as
 * `export/write`'s source names them) and its options. Where to is the user's to pick.
 */
export type ExportAction = {
  /** One of the plugin's exporters, by format. */
  format: string;
  /** The drive, by id or name: a drive exporter's library, else whose tracks to give it. */
  drive?: string | null;
  /** A set exporter's set. */
  set?: string | null;
  /** A mix exporter's mix. */
  mix?: string | null;
  /** As the exporter's `options` schema says. */
  options?: { [key: string]: unknown };
};

/** `analyze`'s params. */
export type AnalyzeAction = {
  /** One of the plugin's analyzers. */
  analyzer: string;
  /** The drive, by id or name. */
  drive: string;
  /** Only these tracks, by id [default: every one]. */
  tracks?: number[];
};

/** `command`'s params. */
export type CommandAction = {
  /** One of the plugin's commands. */
  command: string;
  /** As the command's `params` schema says. */
  params?: { [key: string]: unknown };
};

/** `pull`'s and `sync`'s params. */
export type DriveAction = {
  /** The drive, by id or name. */
  drive: string;
};

export type OrphanPlan = {
  drive: string;
  root: string;
  files: OrphanFile[];
  /** Total size of `files`. */
  bytes: number;
  /** Space needed for the undo copy of the database and the deleted files. */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
};

export type OrphanCleanReport = {
  files_deleted: number;
  freed_bytes: number;
  undo_copy: string | null;
  fingerprint: Hash | null;
};

export type CheckReport = {
  drives: string[];
  items: CheckItem[];
  problems: number;
  warnings: number;
  /** The player models each drive was checked against, and where they came from. */
  players: DrivePlayers[];
  /** Tracks a player won't load, grouped as the `formats` items describe them. */
  unloadable: Unloadable[];
  /**
   * With [`CheckOptions::audio`]: audio files with a problem, grouped as the `audio` items
   * describe them.
   */
  audio: AudioIssues[];
  /** Tracks whose level may be a problem, as the `loudness` items describe them. */
  loudness: DriveLoudness[];
};

export type DrivePlayers = {
  drive: string;
  models: string[];
  from: PlayersFrom;
  /** The library they're remembered for (with `from: library`). */
  export?: string | null;
};

/** Where a drive's player models came from. */
export type PlayersFrom =
  /** `--players`. */
  | "given"
  /** Remembered for the drive's export. */
  | "export"
  /** Remembered for every export. */
  | "default"
  /** None given or remembered. */
  | "none";

/** Tracks one player won't load, for one reason. */
export type Unloadable = {
  drive: string;
  player: string;
  /** `problem`, or `warning` when it rests on a value the model's specs only infer. */
  level: Level;
  /** The format (`FLAC`), or the file extension when it's no format players list. */
  format: string;
  reason: Unplayable;
  /** The sample rate (Hz) the player doesn't take, when that's the reason. */
  sample_rate?: number | null;
  /** The bit depth the player doesn't take, when that's the reason. */
  bit_depth?: number | null;
  /** The `formats` item's message. */
  message: string;
  /** One per audio file. */
  tracks: TrackRef[];
  /**
   * The files are lossless, so packing them as lossless copies the player plays fixes this
   * (see [`crate::pack::Transcode`]).
   */
  transcodable: boolean;
};

/** How a model gets on with a file. */
export type Unplayable =
  /** It doesn't play the format at all. */
  | "format"
  /** It plays the format, but not at the file's sample rate. */
  | "sample_rate"
  /** It plays the format, but not at the file's bit depth. */
  | "bit_depth"
  /** It plays the format, but neither at the file's sample rate nor at its bit depth. */
  | "sample_rate_and_bit_depth";

/** Audio files with one kind of problem. */
export type AudioIssues = {
  drive: string;
  level: Level;
  /** `truncated`, `unreadable`, `undecodable` or `length_differs` (see [`probe::AudioProblem`]). */
  kind: string;
  /** The `audio` item's message. */
  message: string;
  files: AudioFinding[];
};

/** One drive's tracks whose level may be a problem. */
export type DriveLoudness = {
  drive: string;
  tracks: LoudnessFinding[];
};

/** Each analyzer's scores. */
export type BenchReport = {
  /**
   * Key reports by analyzer (`rekordbox`, `sound.tempo-key-loudness`): `score` is MIREX's
   * weighted score.
   */
  keys: { [key: string]: KeyOutcomeReport };
  /** Tempo reports by analyzer: `score` is Accuracy1. */
  tempos: { [key: string]: TempoOutcomeReport };
  /** Tempo Accuracy2 (percent) by analyzer. */
  accuracy2: { [key: string]: number };
  /**
   * Annotated tracks the analysis had no audio for: not on the drive, missing from it, or not in
   * the audio folder.
   */
  unmatched: number;
  /**
   * Audio files that couldn't be analysed: `[name, error]`, once for each analyzer that failed
   * on it.
   */
  failed: [string, string][];
};

/** How one analyzer did. */
export type KeyOutcomeReport = {
  /** How many tracks were scored. */
  tracks: number;
  /** Tracks with each outcome, every outcome listed. */
  counts: { [key: string]: number };
  /** The tracks it didn't get fully right, in the order they came, with what it did instead. */
  misses: [string, KeyOutcome][];
  /** The mean credit, 0 to 1: MIREX's weighted key score, or tempo Accuracy1. */
  score: number;
};

/** How one analyzer did. */
export type TempoOutcomeReport = {
  /** How many tracks were scored. */
  tracks: number;
  /** Tracks with each outcome, every outcome listed. */
  counts: { [key: string]: number };
  /** The tracks it didn't get fully right, in the order they came, with what it did instead. */
  misses: [string, TempoOutcome][];
  /** The mean credit, 0 to 1: MIREX's weighted key score, or tempo Accuracy1. */
  score: number;
};

/**
 * A tempo estimate against the annotation, within [`TOLERANCE`] (4%) of the annotation times the
 * factor (Gouyon et al. 2006). Accuracy1 counts [`TempoOutcome::Correct`]; Accuracy2 also counts
 * the double, half, triple and third tempos.
 */
export type TempoOutcome =
  /** The annotated tempo. */
  | "correct"
  /** The estimate is double the annotated tempo. */
  | "double"
  /** The estimate is half the annotated tempo. */
  | "half"
  /** The estimate is three times the annotated tempo. */
  | "triple"
  /** The estimate is a third of the annotated tempo. */
  | "third"
  /** Any other tempo. */
  | "other"
  /** The analyzer gave no tempo. */
  | "missing";

export type DriveHistory = {
  drive: string;
  lists: HistoryList[];
  warnings: string[];
};

/** One history list: the tracks a player played during one session, in order. */
export type HistoryList = {
  name: string;
  /** Folders and name (OneLibrary can keep history lists in folders). */
  path: string;
  /**
   * The database it was read from: `device_library` (`export.pdb`) or `onelibrary` (the first
   * one, when both hold it).
   */
  database: string;
  tracks: Track[];
  /** Entries whose track isn't in the library any more. */
  missing: number;
};

export type HistoryArchive = {
  /** Oldest first. */
  lists: ArchivedHistory[];
  /** Snapshots read. */
  snapshots: number;
  /** Snapshots that couldn't be read. */
  warnings: string[];
};

/** One history list: the tracks a player played during one session, in order. */
export type ArchivedHistory = {
  name: string;
  /** Folders and name (OneLibrary can keep history lists in folders). */
  path: string;
  /**
   * The database it was read from: `device_library` (`export.pdb`) or `onelibrary` (the first
   * one, when both hold it).
   */
  database: string;
  tracks: Track[];
  /** Entries whose track isn't in the library any more. */
  missing: number;
  /** The earliest snapshot holding it: it was recorded before then. */
  first_seen: Sighting;
  /**
   * It was recorded after this: when the snapshot before `first_seen` of the same drive was
   * taken (which didn't hold it). `None` when that drive wasn't pulled before.
   */
  recorded_after: Timestamp | null;
  /** How many snapshots hold it. */
  snapshots: number;
};

/** Where an archived list was first seen. */
export type Sighting = {
  snapshot: Hash;
  short_id: string;
  created: Timestamp;
  export: string;
  /** The drive the snapshot was pulled from. */
  drive: string | null;
};

export type PlayStats = {
  /** What the statistics are about: a drive, or a snapshot. */
  source: string;
  tracks: number;
  history_lists: number;
  /** Tracks with a play count or in a history list. */
  played: number;
  /** Play count 0 and in no history list. */
  never_played: TrackRef[];
  /** Most played first. */
  most_played: TrackPlays[];
  /** With a `since` snapshot: what was played between it and this state. */
  since: PlayedSince | null;
};

export type TrackPlays = {
  track: TrackRef;
  /** The play count rekordbox and the players keep (the higher of the two databases'). */
  play_count: number;
  /** History lists the track appears in. */
  history_lists: number;
};

export type PlayedSince = {
  snapshot: Hash;
  short_id: string;
  created: Timestamp;
  /** History lists recorded since. */
  new_histories: string[];
  /** Tracks played since, most first. */
  tracks: PlayDelta[];
};

export type PlayDelta = {
  track: TrackRef;
  before: number;
  after: number;
  /** History lists recorded since that the track appears in. */
  history_lists: number;
};

/** What one player, all-in-one system or mixer reads from a USB drive. */
export type Model = {
  /** As AlphaTheta writes it: `CDJ-2000NXS2`, `OPUS-QUAD`. */
  name: string;
  /** What sort of equipment it is. */
  kind: Kind;
  /** Reads Device Library (`export.pdb`). */
  export_pdb: Spec_for_boolean;
  /** Reads OneLibrary (`exportLibrary.db`, called Device Library Plus before October 2025). */
  onelibrary: Spec_for_boolean;
  /** Whether it reads exFAT drives. */
  exfat: Spec_for_Exfat;
  /** The formats it plays. A format missing from the list doesn't play. */
  audio: Audio[];
  /** The list of formats is itself inferred: a format missing from it probably doesn't play. */
  audio_inferred: boolean;
  /** What else is worth knowing about it. */
  notes: string[];
  /** Where the values come from. */
  source: string;
};

/** What sort of equipment a model is. */
export type Kind =
  /** A multi player (CDJ, XDJ-1000...). */
  | "player"
  /** Players and a mixer in one unit (XDJ-XZ, OPUS-QUAD...). */
  | "all_in_one"
  /** A mixer that reads USB drives for settings and firmware only. */
  | "mixer";

/** A value, and whether it's inferred rather than documented. */
export type Spec_for_boolean = {
  /** The value. */
  value: boolean;
  /** Whether no source confirms the value, so it's inferred (from a related model, say). */
  inferred: boolean;
};

/** A value, and whether it's inferred rather than documented. */
export type Spec_for_Exfat = {
  /** The value. */
  value: Exfat;
  /** Whether no source confirms the value, so it's inferred (from a related model, say). */
  inferred: boolean;
};

/** Whether a model reads exFAT. */
export type Exfat =
  /** It doesn't. */
  | "no"
  /** It does, with any firmware. */
  | "yes"
  /** With this firmware version or later. */
  | {
    firmware: string;
  };

/** One audio format a model plays, at these sample rates (Hz) and bit depths. */
export type Audio = {
  /** The format. */
  codec: Codec;
  /** The sample rates it plays, in Hz. */
  rates: number[];
  /** The bit depths it plays. Lossy formats list 16, and their depth isn't checked. */
  depths: number[];
  /** Whether the rates and depths are inferred rather than documented. */
  inferred: boolean;
};

/** An audio format players list. */
export type Codec =
  /** MP3. */
  | "mp3"
  /** AAC. */
  | "aac"
  /** WAV. */
  | "wav"
  /** AIFF. */
  | "aiff"
  /** FLAC. */
  | "flac"
  /** Apple Lossless. */
  | "alac";

/** The player models `check` uses when none are given. */
export type RememberedPlayers = {
  /** For drives of an export without models of its own. */
  default: string[];
  exports: ExportPlayers[];
};

export type ExportPlayers = {
  id: string;
  /** `None` when the export is no longer in the vault. */
  name: string | null;
  models: string[];
};

/** What remembering (or forgetting) player models would change. */
export type PlayersPlan = {
  /**
   * The export they're for; `None` for the default (every export without models of its
   * own).
   */
  export: string | null;
  export_name: string | null;
  /** The models remembered now. */
  from: string[];
  /** The models remembered after (empty: forgotten). */
  to: string[];
};

/** A disk, how players would get on with it as it is, and whether it can be formatted. */
export type DiskView = {
  disk: Disk;
  identity: string;
  compatibility: Compatibility;
  /** Why it can't be formatted (`None`: it can). */
  problem: string | null;
};

/** A whole disk, as the OS's disk tools describe it. */
export type Disk = {
  /** OS identifier: `disk4` (macOS), `/dev/sdb` (Linux), `PhysicalDrive2` (Windows). */
  id: string;
  /** Whole-disk device path. */
  device: string;
  /** Vendor and product, as the OS names them. */
  model: string;
  /** The serial number, where the OS can tell (on macOS, the USB device's). */
  serial?: string | null;
  /** Bytes. */
  size: number;
  /** Bytes per logical sector. */
  sector_size: number;
  /** "USB", "SD"... */
  bus: string | null;
  /** External, removable or hot-pluggable. */
  removable: boolean;
  /** Built into the computer. */
  internal: boolean;
  /** Holds the running operating system. */
  system: boolean;
  /** A disk image, loop device or virtual disk. */
  virtual_disk: boolean;
  /** Write-protected (an SD card's lock switch, say). */
  read_only: boolean;
  /** `None` when the disk has no partition table. */
  scheme: Scheme | null;
  /** Its partitions, and on macOS the APFS volumes in them. */
  volumes: Volume[];
};

/** A disk's partition table. */
export type Scheme =
  /** Master Boot Record ("FDisk", "dos"). */
  | "mbr"
  /** GUID partition table. */
  | "gpt"
  /** Apple partition map. */
  | "apm"
  /** A partition table none of the above. */
  | "other";

/** One partition (or, for disks without a partition table, the disk itself). */
export type Volume = {
  /** OS identifier: `disk4s1`, `/dev/sdb1`, `2:1` (disk:partition on Windows). */
  id: string;
  /** Bytes. */
  size: number;
  /** The file system on it, when there is one the OS recognises. */
  filesystem: FsKind | null;
  /** The file system as the OS names it ("MS-DOS FAT32", "vfat", "exFAT"...). */
  filesystem_name: string | null;
  /** The volume label. */
  label: string | null;
  /** Where it's mounted. */
  mount: string | null;
  /** Bytes per cluster, where the OS says. */
  cluster_size: number | null;
  /** The volume's or partition's UUID (a FAT serial number, a GPT GUID...). */
  uuid?: string | null;
};

/** A file system found on a volume. */
export type FsKind =
  /** FAT12. */
  | "fat12"
  /** FAT16. */
  | "fat16"
  /** FAT32. */
  | "fat32"
  /** exFAT. */
  | "exfat"
  /** HFS+ (Mac OS Extended). */
  | "hfsplus"
  /** APFS. */
  | "apfs"
  /** NTFS. */
  | "ntfs"
  /** Any other file system. */
  | "other";

export type FormatPlan = {
  disk: Disk;
  /** Pass this to [`apply`] to confirm the disk. */
  identity: string;
  filesystem: Filesystem;
  scheme: Scheme;
  label: string;
  cluster_size: number;
  /** Size of the new partition. */
  partition_size: number;
  erases: ErasedVolume[];
  /** The locallibrary name and id the drive keeps (only when the OS mounts it afterwards). */
  keeps_name: string | null;
  /** How players will get on with the result. */
  compatibility: Compatibility;
  /** What will run. */
  steps: string[];
  warnings: string[];
};

/** A volume that formatting destroys. */
export type ErasedVolume = {
  volume: Volume;
  /** locallibrary's name for the drive, if it was adopted. */
  drive_name: string | null;
  /**
   * Its role in the vault. An archive or retired drive is only erased when writing to one is
   * allowed (see [`crate::fleet::check_target`]).
   */
  role: Role | null;
  /** Retired in the vault. */
  retired: boolean;
  /** Tracks in the rekordbox library on it, if any. */
  tracks: number | null;
  /** Whether that library's current state is in the vault (`None`: no library, or no vault). */
  in_vault: boolean | null;
};

/** What a drive is for. */
export type Role =
  | "backup"
  /** Where rekordbox exports go: the source for the rest of its group. */
  | "primary"
  /** Taken out to play sets. */
  | "set"
  /** Kept as it is: never overwritten by a sync unless forced. */
  | "archive";

export type FormatReport = {
  disk: string;
  filesystem: Filesystem;
  label: string;
  /** Where the new volume is mounted (`None` if the OS didn't mount it). */
  mount: string | null;
  /** Cluster size of the mounted volume, as the OS reports it. */
  cluster_size: number | null;
  capacity: number | null;
  /** The locallibrary name the drive kept. */
  drive_name: string | null;
};

export type AccountStatus = {
  /** The signed-in account (`None`: not signed in). */
  account: AccountInfo | null;
  /** The handle last signed in with, to offer next time. */
  last_handle: string | null;
};

/** The signed-in Atmosphere account. */
export type AccountInfo = {
  did: string;
  /** As the account's server reports it (`None` when the handle doesn't check out). */
  handle: string | null;
  /** The account's data server (PDS). */
  pds: string;
  /** Where it signed in: the PDS, or an entryway such as `https://bsky.social`. */
  auth_server: string;
  /** What was given. */
  scopes: string[];
  signed_in_at: Timestamp;
  /** The latest a session can last on Bluesky's servers; sign in again before then. */
  sign_in_again_by: Timestamp;
  access_expires_at: Timestamp | null;
  client: Client;
  storage: Storage;
};

/** How locallibrary introduces itself to the account's server. */
export type Client =
  /**
   * The `http://localhost` development client: nothing to host, but servers show it as a
   * local app and ask for approval at every sign-in.
   */
  | {
    kind: "loopback";
  }
  /** A client metadata document at this HTTPS URL (see [`client_metadata`]). */
  | {
    kind: "hosted";
    client_id: string;
  };

/** Where secrets are kept. */
export type Storage =
  /** macOS Keychain, Windows Credential Manager, or the Secret Service on Linux. */
  | "keychain"
  /**
   * Files in the vault folder, readable only by you (`atmosphere-session.json`,
   * `secrets/plugins/<id>.json`): for computers without a keychain (a Linux server without a
   * desktop session).
   */
  | "file";

/** What `account flags` shows. */
export type FlagReport = {
  /** Every flag this version knows. */
  flags: FlagState[];
  freshness: Freshness;
  /** When the website last answered, however long ago. */
  fetched_at: Timestamp | null;
  /** The session can't ask about flags that target an account or group: only a new sign-in can. */
  needs_sign_in: boolean;
};

/** A flag in [`FlagReport`]. */
export type FlagState = {
  key: string;
  on: boolean;
};

/** How much an answer can be gone by. */
export type Freshness =
  /** Younger than [`FRESH`]. */
  | "fresh"
  /** The website hasn't answered since, but it's younger than [`LAST_KNOWN_GOOD`]. */
  | "stale"
  /** No answer, or one older than that: every flag is off. */
  | "none";

/** A sign-in waiting for the browser. */
export type LoginStart = {
  /** Pass to [`finish_login`] / [`finish_login_with_url`]. */
  id: string;
  /** Open this in the browser. */
  url: string;
  /** The host the account signs in at, e.g. `bsky.social`. */
  server: string;
  redirect_uri: string;
  /** The client signing in. */
  client: Client;
  /** Why it isn't locallibrary's own client, when it fell back to the development one. */
  note: string | null;
};

export type LogoutReport = {
  /** The account that was signed in (`None`: nobody was). */
  account: AccountInfo | null;
  /**
   * Whether the server revoked the session's tokens. When it couldn't be reached (or offers
   * no revocation), the session is still removed from this computer and ends on its own.
   */
  revoked: boolean;
  /**
   * Why some of the session's secrets are still on this computer (the keychain didn't
   * answer); signing out again tries again. `None`: they're gone.
   */
  left_behind: string | null;
};

export type TealPlays = {
  on: boolean;
  /**
   * The scope the session lacks to write plays: sign in again asking for it
   * ([`atmosphere::teal::PLAY_SCOPE`]) before any is written.
   */
  missing_scope: string | null;
};

/** A record written: where, and its content hash. */
export type Written = {
  uri: string;
  cid: string;
};

export type ProfileView = {
  /** Everything worked out (stays on this computer). */
  report: ProfileReport;
  prefs: ProfilePrefs;
  /** Sections the document includes. */
  published: ProfileSection[];
  /** What a public profile would show. */
  document: ProfileDocument;
};

export type ProfileReport = {
  generated: Timestamp;
  options: ProfileOptions;
  basis: Basis;
  sources: SourceInfo[];
  summary: ProfileSummary;
  sets: SetsSection;
  tempo: TempoSection;
  arc: ArcSection;
  mixing: MixingSection;
  keys: KeysSection;
  /** `None` without analysis files. */
  energy: EnergySection | null;
  /** Collection tracks with a genre. */
  genres: RankedSection;
  /** Plays (or tracks) with a label. */
  labels: RankedSection;
  /** Collection tracks with an artist, each credited artist counted. */
  artists: RankedSection;
  era: EraSection;
  signature: SignatureSection;
  /** `None` without analysis files. */
  prep: PrepSection | null;
  library: LibrarySection;
  /**
   * The models the DJ plays on, as the vault remembers them (`players.json`): what `check`
   * checks drives against.
   */
  players: string[];
  /** `None` when no drive has My Settings files and the vault has no settings profile. */
  style: StyleSection | null;
  warnings: string[];
};

export type ProfileOptions = {
  /**
   * Only sets played on or after this day. Sessions (without declared sets) count from the day
   * a pull first archived them; those still only on a drive are recent, so they always count.
   */
  since: string | null;
  /** Only sets played on or before this day (sessions still only on a drive don't count). */
  until: string | null;
  /** Without declared sets: sessions with fewer tracks (sound checks, previews) don't count. */
  min_set_tracks: number;
  /** How many entries ranked lists keep. */
  top: number;
  /** Read analysis files for phrase mood and cue statistics (one or two small files per track). */
  analysis: boolean;
  /** The DJ's genre spellings, e.g. `{"dnb": "Drum & Bass"}` (see [`ProfilePrefs`]). */
  genre_aliases: { [key: string]: string };
  /**
   * Collaborations kept as one act, and ones split, whoever is credited alone (see
   * [`ProfilePrefs`]).
   */
  artists_together: string[];
  artists_apart: string[];
};

/**
 * What the numbers about plays describe (sets, tempo, keys, labels and the rest). Genres,
 * artists, era and energy always count the collection, each track once.
 */
export type Basis =
  /** Tracks as played in the DJ's sets (a track played in three sets counts three times). */
  | "plays"
  /**
   * No sets declared (or the vault left out): tracks as played in the history lists players
   * recorded with `min_set_tracks` or more tracks, which can be practice as well as gigs.
   */
  | "history"
  /**
   * Nothing played to count (no sets in the range, or no sets declared and no history lists):
   * the library, each track once.
   */
  | "library";

export type SourceInfo = {
  /** `collection` (rekordbox's `master.db` on this computer), `drive` or `vault`. */
  kind: string;
  name: string;
  /** History lists (sessions) read. */
  history_lists: number;
  tracks: number;
};

export type ProfileSummary = {
  headline: string;
  tags: Tag[];
};

/** A trait the numbers support, with the evidence. */
export type Tag = {
  id: string;
  label: string;
  why: string;
};

/**
 * The sets the numbers come from: the DJ's, or the sessions standing in for them (see
 * [`ProfileReport::basis`]).
 */
export type SetsSection = {
  count: number;
  /** Track appearances across every set. */
  plays: number;
  distinct_tracks: number;
  median_tracks: number;
  longest: number;
  /** The days of the oldest and newest sets ([`SetInfo::date`]). */
  oldest: string | null;
  newest: string | null;
  /** Sessions only on a drive, which the vault hasn't archived yet. */
  not_archived: number;
  /** Sessions left out for having fewer than `min_set_tracks` tracks. */
  too_short: number;
  /** Newest first (sessions only on a drive, undated, first). */
  list: SetInfo[];
};

export type SetInfo = {
  /**
   * The set's id, or the session's (its history list's fingerprint, see
   * [`crate::sets::Session::id`]).
   */
  id: string;
  /** The set's title, else its venue; the session's history list (folders and name). */
  name: string;
  /**
   * Where: the set's venue and city; the drive a session was read from, or whose snapshot
   * archived it.
   */
  place: string;
  /**
   * The day the set was played. A session has no such day: this is the day a pull first
   * archived it (it was played then or before), and none while it's only on a drive.
   */
  date: string | null;
  tracks: number;
  opening_bpm: number | null;
  closing_bpm: number | null;
  /** Share of transitions between keyed tracks that are harmonic. */
  harmonic_share: number | null;
};

export type TempoSection = {
  /** Plays (or tracks) with a BPM. */
  tracks: number;
  median: number | null;
  /** Where the middle 80% sits: the 10th and 90th percentiles. */
  core: BpmRange | null;
  p25: number | null;
  p75: number | null;
  min: number | null;
  max: number | null;
  bin_width: number;
  /** Covering the 2nd to 98th percentile. */
  histogram: TempoBin[];
};

export type TempoBin = [bpm: number, count: number];

export type ArcSection = {
  /** Sets long enough to have a shape (6+ tracks with a BPM). */
  sets: number;
  /** Median BPM over the first and last quarter of a set, averaged over sets. */
  opening_bpm: number | null;
  closing_bpm: number | null;
  /**
   * Shares of sets whose closing quarter is at least 2 BPM faster, within 2 BPM, or at least
   * 2 BPM slower than their opening quarter.
   */
  builds: number;
  steady: number;
  winds_down: number;
  /** BPM relative to each set's median, across ten stretches of a set, averaged over sets. */
  curve: (number | null)[];
};

export type MixingSection = {
  /**
   * Pairs of tracks played one after the other within sets (not across a track gone from
   * the library, nor a track played twice in a row).
   */
  transitions: number;
  /** Transitions where both keys are known. */
  keyed: number;
  same_key: number;
  adjacent: number;
  relative: number;
  energy_boost: number;
  clash: number;
  /** (same + adjacent + relative + energy boost) / keyed. */
  harmonic_share: number | null;
  /** Transitions where both BPMs are known. */
  timed: number;
  /**
   * Median tempo change between consecutive tracks, in percent (half and double time count
   * as the same tempo).
   */
  median_step_pct: number | null;
  within_3pct: number | null;
  within_6pct: number | null;
  /** Transitions that only line up at half or double time. */
  half_double: number;
  /** Transitions where both tracks have a genre. */
  genred: number;
  genre_change_share: number | null;
};

export type KeysSection = {
  tracks: number;
  /** Every Camelot key in wheel order (1A, 1B, 2A ... 12B), with its count. */
  wheel: KeyCount[];
  minor_share: number | null;
  top: Share[];
};

export type KeyCount = [key: string, count: number];

export type Share = {
  name: string;
  count: number;
  /** Of `known`. */
  share: number;
};

export type EnergySection = {
  /** Collection tracks whose phrase analysis was read. */
  tracks: number;
  high: number;
  mid: number;
  low: number;
  /** Average mood (high 1, mid 0.5, low 0) across ten stretches of a set. */
  curve: (number | null)[];
};

export type RankedSection = {
  /** Plays, or tracks, with a value. */
  known: number;
  distinct: number;
  top: Share[];
};

export type EraSection = {
  /** Collection tracks with a release year. */
  tracks: number;
  median_year: number | null;
  oldest: number | null;
  newest: number | null;
  /** Released this year or last. */
  recent_share: number | null;
  /** Oldest first. */
  decades: DecadeCount[];
};

export type DecadeCount = [decade: number, count: number];

export type SignatureSection = {
  /** Played in two or more sets, most sets first. */
  tracks: PlayedTrack[];
  /** The same move from one track into another, in two or more sets. */
  transitions: SignatureTransition[];
  /** Opened (or closed) two or more sets. */
  openers: PlayedTrack[];
  closers: PlayedTrack[];
  /** Every track played, most sets first. */
  played: PlayedTrack[];
};

export type PlayedTrack = {
  name: string;
  artist: string;
  title: string;
  /** Sets it appears in. */
  sets: number;
  plays: number;
  opened: number;
  closed: number;
  /**
   * A declared set marks it unnamed (`sets edit --unnamed`): the public document never names
   * it.
   */
  unnamed?: boolean;
};

export type SignatureTransition = {
  from: string;
  to: string;
  sets: number;
};

export type PrepSection = {
  /** Collection tracks whose cues were read. */
  tracks: number;
  hot_cue_share: number;
  /** Hot cues per track, on tracks that have any. */
  hot_cues_per_track: number | null;
  memory_cue_share: number;
  loop_share: number;
};

export type LibrarySection = {
  tracks: number;
  playlists: number;
  folders: number;
  rated_share: number | null;
  coloured_share: number | null;
  /** Tracks played in at least one set. */
  played_share: number | null;
  /**
   * Extra files of a recording already counted (the most any one library has): copies such
   * as `Track-1.mp3` left by repeated exports. `locallibrary doctor` lists them.
   */
  duplicate_files: number;
};

export type StyleSection = {
  /** `settings profile` (the vault's) or the drive the files were read from. */
  source: string;
  values: StyleValue[];
};

export type StyleValue = {
  key: string;
  label: string;
  value: string;
  value_label: string;
};

/** The DJ's choices about their profile, kept in the vault. */
export type ProfilePrefs = {
  /**
   * Sections the document includes (`None`: the defaults, see
   * [`Section::published_by_default`]). One that isn't [publishable](Section::publishable)
   * (saved before it stopped being) is ignored.
   */
  sections?: ProfileSection[] | null;
  precision: Precision;
  /** Tracks ("Artist - Title") to list first among signature tracks, in this order. */
  pinned: string[];
  /** Tracks never named (unreleased promos, edits, dubplates). They still count in the numbers. */
  hidden: string[];
  /** Artists never named, wherever they're credited. */
  hidden_artists: string[];
  /** The DJ's genre spellings: genre text as tagged → genre as shown. */
  genre_aliases: { [key: string]: string };
  /**
   * Collaborations kept as one act whoever is credited alone ("Above & Beyond"), here and in
   * the player's Browse ([`crate::model::CollabRule`]).
   */
  artists_together?: string[];
  /** Collaborations split into their acts whoever is credited alone. */
  artists_apart?: string[];
  /** The DJ's own one-line description, instead of the generated one. */
  headline?: string | null;
};

export type ProfileDocument = {
  version: number;
  generatedAt: Timestamp;
  precision: Precision;
  /** `plays`, `history` or `library` (see [`Basis`]). */
  basis: Basis;
  sets?: DocSets | null;
  energy?: DocEnergy | null;
  genres?: DocShare[] | null;
  /** A track credited to several artists counts for each, so shares can add up to more than 1. */
  artists?: DocShare[] | null;
  era?: DocEra | null;
  library?: DocLibrary | null;
  /** The models the DJ plays on, as the player table spells them (`CDJ-3000`). */
  players?: string[] | null;
};

/** A count: exact, or (rounded) a round number it's at least. */
export type DocSets = {
  /** Year of the oldest set. */
  since?: number | null;
  medianTracks: number;
} & ({
  count: number;
} | {
  atLeast: number;
});

export type DocEnergy = {
  high: number;
  mid: number;
  low: number;
};

export type DocShare = {
  name: string;
  share: number;
};

export type DocEra = {
  medianYear?: number | null;
  recent?: number | null;
};

export type DocLibrary = {
  tracks: Count;
  playlists: Count;
};

/** A count: exact, or (rounded) a round number it's at least. */
export type Count = {
  count: number;
} | {
  atLeast: number;
};

/** A record ready to publish, and what's published in its place now. */
export type PublishPlan = {
  /** The account it goes to. `None`: nobody's signed in, so it can only be looked at. */
  account: AccountInfo | null;
  collection: string;
  rkey: string;
  /** `at://did/collection/rkey` (`None` while signed out). */
  uri: string | null;
  /** The record exactly as it will be written. */
  record: unknown;
  /**
   * What's published there now, as Local Network's directory has it (`None`: nothing yet, as
   * far as it knows).
   */
  current: Fetched | null;
  /** Whether publishing changes anything (time stamps aside). */
  changed: boolean;
  /**
   * The scope the session lacks to write the record: sign in again allowing publishing
   * (`account.login.begin` with `publish: true`) before applying.
   */
  missing_scope: string | null;
  /** What the DJ should know before publishing, in words: guesses made, things left out. */
  notes: string[];
};

/** A record as the directory has it. */
export type Fetched = {
  uri: string;
  /** The version the directory has. */
  cid: string;
  /**
   * The record as its collection's record script kept it, which may leave fields out and add
   * its own.
   */
  value: unknown;
};

/** A record published. */
export type Published = {
  uri: string;
  /** Its content hash. */
  cid: string;
  /** False when what's published was already the same, so nothing was written. */
  written: boolean;
  record: unknown;
};

/**
 * What looking up the MusicBrainz IDs of a set's tracks did (`sets.lookup`), counting the tracks
 * the record names without IDs by file, once however often the set plays them.
 */
export type SetLookup = {
  /**
   * Tracks the analyzers ran on (or had worked out already): those on a plugged-in drive that
   * lists them.
   */
  asked: number;
  /** Of those, tracks that got MusicBrainz IDs, now kept in the set. */
  found: number;
  /** Of those, tracks an analyzer failed on. Each failure was a warning. */
  failed: number;
  /** Tracks whose files are on no plugged-in drive: not looked up. */
  unmounted: number;
};

/** A published record to take down, and what's published there now. */
export type UnpublishPlan = {
  /** The account it's taken from. `None`: nobody's signed in, so nothing can be taken down. */
  account: AccountInfo | null;
  collection: string;
  rkey: string;
  /** `at://did/collection/rkey` (`None` while signed out). */
  uri: string | null;
  /**
   * What's published there now, as Local Network's directory has it. `None`: it has none, or
   * couldn't be asked, which doesn't say there's nothing there: taking it down asks the
   * account's own data server.
   */
  current: Fetched | null;
  /** Why the directory couldn't be asked. */
  unasked: string | null;
  /**
   * The scope the session lacks to delete the record: sign in again allowing publishing
   * (`account.login.begin` with `publish: true`) before applying.
   */
  missing_scope: string | null;
};

/** A record taken down: nothing is published there now. */
export type Unpublished = {
  uri: string;
  /** The account's data server says it deleted a record. False: it didn't say there was one. */
  deleted: boolean;
};

/** Someone's published My Settings, and how importing them changes the settings profile. */
export type SettingsImportPlan = {
  from: Resolved;
  uri: string;
  cid: string;
  published: PublishedSettings;
  /**
   * Whether importing replaces the whole base, so settings they didn't publish become unset.
   * Otherwise their settings are added to the base, over the values it has for them.
   */
  replace: boolean;
  /** Base values that change. */
  changes: BaseChange[];
};

/** An account found from its handle or DID. */
export type Resolved = {
  did: string;
  /** When it was found by handle. */
  handle: string | null;
};

/** The settings a published settings record holds, as a settings profile's base values. */
export type PublishedSettings = {
  values: { [key: string]: string };
  /**
   * `group.field = value` entries this version of locallibrary doesn't know (newer firmware,
   * or a newer locallibrary), left out.
   */
  skipped: string[];
  updated_at: string | null;
};

/** A performance: what the DJ played, where and when. */
export type Set = {
  /**
   * A TID ([`new_id`]): the record key when it's published, and how commands name it (any
   * unique prefix of 4 or more characters).
   */
  id: string;
  title?: string | null;
  /** The day it was played (local). */
  date: string;
  /**
   * `club`, `festival`, `radio`, `livestream`, `studio` (`mix` in older sets), the Lexicon's
   * `knownValues`, or the DJ's own word.
   */
  kind?: string | null;
  venue?: string | null;
  city?: string | null;
  /** ISO 3166 country code, `GB`. */
  country?: string | null;
  /** The event it was part of: the `at://` URI of a `community.lexicon.calendar.event` record. */
  event?: string | null;
  /** Who they played with (back to back). */
  with?: Partner[];
  /**
   * Where people can listen to it (Mixcloud, SoundCloud, YouTube...), at most [`LINK_LIMIT`]:
   * one for each destination that published it, and the ones the DJ added.
   */
  links?: SetLink[];
  /**
   * The Atmosphere record its recording can be played from (a plyr.fm track), as the plugin
   * that published it there said.
   */
  recording_record?: StrongRef | null;
  /** The recording on this computer the tracklist was found in. */
  recording?: SetRecording | null;
  /** The DJ's own notes. Never published. */
  notes?: string | null;
  /** The sessions it was built from, by id ([`Session::id`]). */
  sessions?: string[];
  /** In play order. */
  tracks: SetEntryOutput[];
  created_at: Timestamp;
  updated_at: Timestamp;
};

/** Someone the DJ played with. */
export type Partner = {
  name: string;
  /** Their Atmosphere account, when known. */
  did?: string | null;
};

/** Somewhere people can listen to a set. */
export type SetLink = {
  /** `https://...` */
  uri: string;
  /** What it is, as the plugin that published the set there named it (`plyr.fm`). */
  name?: string | null;
  /**
   * The destination that published the set there (`mixcloud:mix`): publishing there again
   * replaces this link. None for one the DJ added.
   */
  from?: string | null;
};

/** An Atmosphere record and the version of it meant, as `com.atproto.repo.strongRef` has them. */
export type StrongRef = {
  /** Its at:// URI. */
  uri: string;
  /** Its CID. */
  cid: string;
};

/** A recording of a set. */
export type SetRecording = {
  path: string;
  /** The mix report kept in the vault for it (`mix.reports.get`). */
  report?: string | null;
};

/** Which players a packed drive's copies are for, and how they're made. */
export type TranscodeOutput = {
  /** Player models (see `players models`); none: the ones remembered for the source's export. */
  players: string[];
  /** The container copies are written in: AIFF unless given. */
  container: Container;
  /**
   * Also decode lossy files the players can't play (an MP3 at 22.05 kHz) into lossless copies:
   * bigger, but no further loss. Lossy files are never encoded lossy again.
   */
  decode_lossy: boolean;
};

/**
 * A set as it was saved, and what's worth telling the DJ about it (tentative matches, tracks
 * logged but not heard in the recording, a day to check, how inserted tracks were found).
 */
export type SetChange = {
  set: Set;
  notes: string[];
};

export type SetExportReport = {
  format: SetFormat;
  /** The document, when it wasn't written to a file. */
  text?: string | null;
  path?: string | null;
  /** Tracks written. */
  tracks: number;
  /** Rules of the format the set breaks, and tracks left out. */
  warnings: string[];
};

/** A track's place in a set. */
export type Appearance = {
  /** The set's id. */
  set: string;
  date: string;
  title?: string | null;
  venue?: string | null;
  /** From 1. */
  position: number;
  /** Seconds from the start of the set, when known. */
  start_seconds?: number | null;
  /** The track as the set has it: `Artist - Title`. */
  track: string;
};

/** The sets the sessions suggest, and the sessions they're made of. */
export type Suggestions = {
  /** Newest first. */
  candidates: Candidate[];
  /** The candidates' sessions, newest first. */
  sessions: Session[];
};

/** Sessions that look like one set. */
export type Candidate = {
  /** Their ids, newest first. */
  sessions: string[];
  /**
   * When it was played: the imported logs' times when there are some, else the time every
   * session's window shares.
   */
  window: Window;
  /** Different tracks the sessions logged. */
  tracks: number;
  /**
   * How much it looks like a set, 0 to 100: up to 40 for its tracks, 20 for a drive taken to
   * sets, 30 for a recording that has its tracks, 10 for several drives.
   */
  score: number;
  /** The evidence, in words. */
  reasons: string[];
};

/**
 * When a session was recorded, as far as anyone can tell. Players have no clock, so for a
 * history list it's a window: after locallibrary last saw the drive without the list, before it
 * first saw it with it.
 */
export type Window = {
  /** Recorded after this, when known. */
  after: Timestamp | null;
  /** Recorded before this, when known. */
  before: Timestamp | null;
  /**
   * The times come from the log itself (an imported log): when the first track started and
   * the last one stopped.
   */
  exact: boolean;
};

/**
 * A session: one run of play logging. A history list a player recorded, or a log imported from
 * another tool ([`ImportedSession`]).
 */
export type Session = {
  /**
   * The list's fingerprint ([`crate::plays::HistoryList::fingerprint`]): the same wherever
   * it's read. Commands take any unique prefix of 4 or more characters.
   */
  id: string;
  name: string;
  /** Folders and name. */
  path: string;
  /**
   * `device_library` (`export.pdb`), `onelibrary`, or the tool a log was imported from
   * (`beat_link_trigger`, or a plugin's importer, `<plugin>.<importer>`).
   */
  source: string;
  /** The mounted drives holding it now. */
  drives: string[];
  /** The drive whose snapshot first held it. */
  first_seen_on?: string | null;
  window: Window;
  /** In play order; `start_seconds` is set for timed logs. */
  tracks: SetEntryOutput[];
  /** Entries whose track isn't in the library any more. */
  missing: number;
  /** Sets built from it, by id. */
  sets: string[];
  /** The DJ said it wasn't a set. */
  dismissed: boolean;
};

/** Every session, newest first, and what couldn't be read. */
export type Gathered = {
  sessions: Session[];
  warnings: string[];
};

/** A play log imported from another tool, with real play times. */
export type ImportedSession = {
  /** Like a history list's fingerprint: the same log imported twice is one session. */
  id: string;
  name: string;
  /** `beat_link_trigger`, or the plugin's importer it was read with (`<plugin>.<importer>`). */
  tool: string;
  /** The file it was imported from. */
  file: string;
  imported_at: Timestamp;
  plays: TimedPlay[];
};

/** One play in an imported log. */
export type TimedPlay = {
  entry: SetEntryOutput;
  started: Timestamp;
  stopped?: Timestamp | null;
  /** The player it was played on (`3`), when the log says. */
  player?: string | null;
};

export type IndexReport = {
  /** Tracks in the library. */
  tracks: number;
  /** Tracks in the index. */
  indexed: number;
  /** Fingerprinted just now (the rest came from the cache). */
  fingerprinted: number;
  /** Audio files missing from the drive. */
  missing: TrackRef[];
  /** Audio files that couldn't be decoded. */
  failed: TrackFailure[];
  /** Tracks over 20 minutes ([`LONGEST_TRACK_SECS`]), left out: recorded sets, not tracks. */
  long: TrackRef[];
  hashes: number;
};

/** A mix's report with what a front end needs to show it and follow along. */
export type IdentifiedMix = {
  mix: MixInfo;
  drive: string;
  /** The drive's identity, to find it again by (absent for a drive locallibrary never adopted). */
  drive_id?: string | null;
  library: IndexReport;
  plays: Play[];
  transitions: Transition[];
  unidentified: Span[];
  /** Fraction of the mix where a track was identified. */
  coverage: number;
  waveform: MixWaveform;
  tempo_range: number;
  analysed_at: Timestamp;
  elapsed_secs: number;
  /**
   * Audio a browser can play for the mix: the recording, or for an Audacity project an export
   * next to it (the file is there; `null` when there's none).
   */
  audio: string | null;
  /**
   * Each play's overview waveform, hot cues and phrases from the drive, in the order of
   * `plays` (asked for with `extras`; empty when the drive isn't mounted).
   */
  extras?: PlayExtras[];
  /** The id the report is kept under in the vault's reports (`mix.reports.get`), when saved. */
  saved?: string | null;
};

/** What was analysed. */
export type MixInfo = {
  path: string;
  /** `audio` or `audacity`. */
  kind: string;
  title: string;
  artist: string | null;
  genre: string | null;
  date: string | null;
  /** The device that recorded it, when the file says (Pioneer DJ's recorders tag their model). */
  recorder: string | null;
  duration_secs: number;
  sample_rate: number;
  channels: number;
  /** Labels from an Audacity project's label tracks. */
  labels: Label[];
  /**
   * Cover image: one given (`mix --cover`), else embedded in the audio file, else an image
   * next to it named like it.
   */
  cover: CoverSource | null;
};

/** A label from a label track (DJs sometimes mark where tracks change). */
export type Label = {
  /** Where the label starts, in seconds from the start of the timeline. */
  start: number;
  /** Where it ends, in seconds. The same as `start` for a point label. */
  end: number;
  /** Its text, which may be empty. */
  title: string;
};

export type CoverSource =
  | {
    kind: "embedded";
    path: string;
  }
  /** An image found next to the recording. */
  | {
    kind: "file";
    path: string;
  }
  /** An image the DJ gave for it. */
  | {
    kind: "given";
    path: string;
  };

/** One track heard in the mix. */
export type Play = {
  track: Track;
  /** Seconds into the mix where the track is first and last heard. */
  start: number;
  end: number;
  /** Seconds into the track at those points. */
  track_start: number;
  track_end: number;
  /** Playback speed: 1.0 as recorded, 1.03 is +3%. */
  tempo: number;
  /**
   * The slowest and fastest speeds it was played at, when the pitch fader was ridden during it
   * (see [`matcher::Found::speed_range`]); `tempo` is then their average.
   */
  speed_range?: [number, number] | null;
  /**
   * Where it was heard at each speed and from which part of the track, in mix order: one line
   * for a steady play, more for a ride or a loop or cue jump. Reports made before these were
   * kept have none.
   */
  lines?: PlayLine[];
  /** The track's BPM at that speed. */
  played_bpm: number | null;
  /** Whether key lock (master tempo) was on: `None` when the speed is too close to 1.0 to tell. */
  key_lock: boolean | null;
  /** Pitch change from the speed, in semitones (0 with key lock). */
  semitones: number;
  /** The track's key in Camelot notation (the library may use note names or Open Key). */
  key: string | null;
  /** The key heard: the track's key moved by `semitones`, in Camelot notation. */
  played_key: string | null;
  /** 0-1. */
  confidence: number;
  votes: number;
  /**
   * How clearly the track is heard, every [`matcher::PRESENCE_STEP`] seconds from `start` (0-1).
   * Fades and EQ swaps show up as slopes.
   */
  presence: number[];
  presence_step: number;
  /** Loops and cue jumps inside the play. */
  jumps: number;
  /** Other library tracks matching the same stretch of the mix. */
  alternates: Alternate[];
};

/** A stretch of a [`Play`] at one speed, from `start` until the next line's. */
export type PlayLine = {
  /** Seconds into the mix. */
  start: number;
  /** Seconds into the track at `start`. */
  track_start: number;
  /** Playback speed: 1.0 as recorded. */
  tempo: number;
};

export type Alternate = {
  track_id: number;
  name: string;
  file_path: string;
  /** The same recording (a duplicate or re-encode) rather than one sharing some material. */
  same_audio: boolean;
};

/** The change from one play to the next. */
export type Transition = {
  /** Indexes into [`MixReport::plays`]. */
  from: number;
  to: number;
  /** When the incoming track is first heard. */
  at: number;
  /** Seconds both are heard together (negative: a gap between them). */
  overlap: number;
  /** `same key`, `±1`, `relative`, `energy boost`, or `clash`, from the played keys. */
  harmony: string | null;
  /** Played tempo change, percent. */
  tempo_change: number | null;
};

/** Stretch of the mix with no track found. */
export type Span = {
  start: number;
  end: number;
};

/** The mix's loudness for drawing it: per column, 0-255. */
export type MixWaveform = {
  columns_per_sec: number;
  peak: number[];
  /** Below 200 Hz, 200 Hz-2 kHz, above 2 kHz. */
  low: number[];
  mid: number[];
  high: number[];
};

/**
 * What the drive adds to a play for following along: the track's overview waveform, hot cues
 * and phrases (and, in the HTML report, its cover art), so a front end needn't ask for each
 * track's analysis.
 */
export type PlayExtras = {
  /**
   * The track's cover art, a JPEG `data:` URL (the HTML report only; `art.get` and `art.path`
   * have it otherwise).
   */
  art?: string | null;
  /**
   * The track's overview waveform: up to 400 columns of four bytes (height 0-255, then red,
   * green and blue), in base64.
   */
  wave: string | null;
  /** Its phrases, in seconds into the track. */
  phrases: PhraseSpan[];
  /** Its hot cues, in seconds into the track. */
  cues: CueMark[];
  /** What analyzers worked out for it that a page shows (the HTML report's), in order. */
  fields?: ShownField[];
};

export type PhraseSpan = {
  start: number;
  end: number;
  /** `Intro`, `Up`, `Chorus`... */
  kind: string;
};

export type CueMark = {
  /** Seconds into the track. */
  t: number;
  /** The hot cue's letter and name: `A`, `B · Drop` (the HTML report gives only the letter). */
  label: string;
  /** `#rrggbb`. */
  color: string | null;
};

/** An analyzer's field, as a page shows it. */
export type ShownField = {
  /** `<plugin>.<field>` (`sound.lufs`). */
  label: string;
  /** As its analyzer says it's shown (`-8.2 LUFS`). */
  value: string;
};

export type MixExport = {
  format: string;
  version: number;
  generator: Generator;
  /** When it was analysed: written as a timestamp (loclib_model::timestamp). */
  analysedAt: Timestamp;
  mix: ExportedMix;
  /** Playback speeds searched, as a fraction either way (0.16 is ±16%). */
  tempoRange: number;
  /** Fraction of the mix where a track was identified, 0-1. */
  coverage: number;
  waveform: ExportWaveform;
  plays: ExportPlay[];
  transitions: ExportTransition[];
  /** Stretches where no track was identified. */
  unidentified: ExportSpan[];
};

export type Generator = {
  name: string;
  version: string;
};

export type ExportedMix = {
  title: string;
  artist?: string | null;
  genre?: string | null;
  date?: string | null;
  /** The player that recorded it, when the file says. */
  recorder?: string | null;
  durationSecs: number;
  /**
   * The cover given for the recording (`mix --cover`) or embedded in it: a JPEG `data:` URL,
   * 320 px square.
   */
  cover?: string | null;
};

/** The mix's loudness per column, 0-255, in three bands. */
export type ExportWaveform = {
  secondsPerColumn: number;
  /** Below 200 Hz. */
  low: number[];
  /** 200 Hz to 2 kHz. */
  mid: number[];
  /** Above 2 kHz. */
  high: number[];
};

export type ExportPlay = {
  track: ExportTrack;
  /** Seconds into the mix where the track is first and last heard. */
  start: number;
  end: number;
  /** Seconds into the track at those points. */
  trackStart: number;
  trackEnd: number;
  /** Playback speed: 1.03 is +3%. */
  tempo: number;
  /** The slowest and fastest speeds, when the pitch fader was ridden; `tempo` is their average. */
  speedRange?: [number, number] | null;
  /**
   * Where it was heard at each speed and from which part of the track, in mix order (see
   * [`ExportLine`]); left out of reports made before they were kept.
   */
  lines?: ExportLine[];
  playedBpm?: number | null;
  /** `None` when the speed is too close to 1.0 to tell. */
  keyLock: boolean | null;
  semitones: number;
  /** Camelot notation (`8A`). */
  key?: string | null;
  playedKey?: string | null;
  /** 0-1. */
  confidence: number;
  /** How clearly the track is heard, every `presenceStep` seconds from `start`, 0-100. */
  presence: number[];
  presenceStep: number;
  /** Loops and cue jumps. */
  jumps: number;
};

/** A track: "ID" for its artist and title (and no more that names it) when the DJ hides it. */
export type ExportTrack = {
  title: string;
  artist?: string | null;
  remixer?: string | null;
  album?: string | null;
  label?: string | null;
  genre?: string | null;
  year?: number | null;
  /** As the library stores it. */
  key?: string | null;
  /** As recorded. */
  bpm?: number | null;
  durationSecs: number;
  /** JPEG `data:` URL, 96 px square. */
  artwork?: string | null;
  /** rekordbox's overview waveform: heights 0-255 and `#rrggbb` colours, one per column. */
  overview?: Overview | null;
  cues?: ExportCue[];
  phrases?: ExportPhrase[];
};

export type Overview = {
  heights: number[];
  colors: string[];
};

/** A hot cue (A-H), seconds into the track. */
export type ExportCue = {
  at: number;
  label: string;
  color?: string | null;
};

/** A phrase from rekordbox's analysis (Intro, Up, Down, Chorus, Verse, Bridge, Outro). */
export type ExportPhrase = {
  start: number;
  end: number;
  kind: string;
};

/**
 * A stretch of a play at one speed, from `start` until the next line's (see
 * [`crate::mix::PlayLine`]).
 */
export type ExportLine = {
  /** Seconds into the mix. */
  start: number;
  /** Seconds into the track at `start`. */
  trackStart: number;
  /** Playback speed: 1.03 is +3%. */
  tempo: number;
};

export type ExportTransition = {
  /** Indexes into `plays`. */
  from: number;
  to: number;
  at: number;
  /** Seconds both are heard together (negative: a gap). */
  overlap: number;
  /** `same key`, `±1`, `relative`, `energy boost` or `clash`. */
  harmony?: string | null;
  /** Played tempo change, percent. */
  tempoChange?: number | null;
};

export type ExportSpan = {
  start: number;
  end: number;
};

/** A report kept in the vault's `reports` folder. */
export type SavedReport = {
  /**
   * Names it in `mix.reports.get` and `mix.reports.html`: its files' name, the title's slug
   * and a hash of the recording's path (see [`id`]).
   */
  id: string;
  /** The mix's title (from its file name when only the HTML page is there). */
  title: string;
  artist: string | null;
  /** The recording it was made from. */
  mix: string | null;
  /** The drive whose library it was matched against. */
  drive: string | null;
  duration_secs: number | null;
  /** Tracks found. */
  tracks: number | null;
  /** Fraction of the mix identified. */
  coverage: number | null;
  analysed_at: Timestamp | null;
  /** The report as data (`<id>.json`): `mix.reports.get` reads it. */
  report: string | null;
  /** The interactive page (`<id>.html`). */
  html: string | null;
  /** The portable export (`<id>.mix.json`), for Local Network. */
  export: string | null;
  /** When one of its files last changed. */
  modified: Timestamp;
};

/** Where a report's interactive page was written. */
export type ReportPage = {
  id: string;
  /** `<id>.html` in the vault's reports folder: open it in a browser or a webview. */
  path: string;
  bytes: number;
  /** The page, when asked for with `inline`. */
  html?: string | null;
};

export type FleetStatus = {
  mounted: FleetDrive[];
  /** Registered drives that aren't mounted (with `all`). */
  offline: KnownDrive[];
  /** Mounted drives sharing one identity (copies of each other). */
  duplicates: Duplicate[];
  /**
   * The exports of the mounted drives (with `all`, of every registered drive too), by name:
   * each with its clones. Drives of no export in the vault are in none.
   */
  exports: FleetExport[];
};

/** A mounted drive's status, with what the registry knows about it. */
export type FleetDrive = {
  drive: DeviceInfo;
  export: string | null;
  /**
   * The export head (left) vs. the drive (right): `identical`, `left_newer` (the drive is
   * behind: push), `right_newer` (the drive has newer changes: pull them), `diverged`... `None`
   * if not linked to an export.
   */
  relation: Relation | null;
  head: SnapshotInfo | null;
  /**
   * Back from a set: the drive is newer than the head only by what players add (history
   * lists, TAG LIST playlists), with this many history lists new or longer. Pulling saves them.
   */
  back_from_set: number | null;
  /** Settings that differ from the profile. */
  settings_drift: number;
  error: string | null;
  role: Role | null;
  /** Write-protected: players can't save history or cues to it. */
  read_only: boolean;
  /** Less free space than players need for history and cues. */
  low_space: boolean;
  log: DriveLog | null;
  /** Other mounted drives claiming the same identity (copies of this one, or this a copy). */
  same_identity_as?: string[];
  /**
   * Recorded edits a rekordbox export replaced (see [`super::exported_over_edits`]): 0, or how
   * many `locallibrary refresh` (or `edits replay`) makes again.
   */
  exported_over_edits: number;
};

/** A drive's logbook, kept in the vault's registry. */
export type DriveLog = {
  first_seen?: Timestamp | null;
  /** Bytes written to it by sync, push and repair. */
  bytes_written: number;
  /** Operations that wrote to it. */
  writes: number;
  clean_ejects: number;
  last_scrub?: CheckEntry | null;
  last_fs_check?: CheckEntry | null;
  /** Newest last, at most 50 (the oldest are dropped). */
  problems?: FleetProblem[];
  /** No longer in use: hidden from listings, refused as a sync target. */
  retired?: Timestamp | null;
};

export type CheckEntry = {
  at: Timestamp;
  ok: boolean;
  summary: string;
};

export type FleetProblem = {
  at: Timestamp;
  /** `damaged_files`, `unreadable_files`, `missing_files`, `repair_failed`, `fs_errors`. */
  kind: string;
  detail: string;
};

/** A drive from the registry. */
export type KnownDrive = {
  id: string;
  name: string;
  role: Role | null;
  export: string | null;
  /** Where it is mounted now, if it is. */
  mounted: string | null;
  last_mount: string;
  last_seen: Timestamp;
  capacity: number | null;
  standing: Standing;
  log: DriveLog;
};

/** Where a drive stood against its export's latest snapshot when it was last seen. */
export type Standing =
  /** It held the latest snapshot. */
  | {
    standing: "up_to_date";
  }
  /**
   * It held an older state: `snapshots` newer ones have been saved since. `held` is the
   * snapshot holding it, none when the export's latest went through it unsaved.
   */
  | {
    standing: "behind";
    snapshots: number;
    held: string | null;
  }
  /**
   * It held a state the vault never saved, which the export's latest never went through (a
   * later export or edit that wasn't pulled).
   */
  | {
    standing: "unsaved";
  }
  /** Not linked to an export, or the export has no snapshots. */
  | {
    standing: "unknown";
  };

/** Mounted drives sharing one identity. */
export type Duplicate = {
  id: string;
  name: string;
  roots: string[];
  /** The one on the disk the identity was given on, when the hardware says. */
  original: string | null;
};

/** An export and its clones, the drives holding it: those plugged in, and those that aren't. */
export type FleetExport = {
  id: string;
  name: string;
  /** Its latest snapshot. */
  head: SnapshotInfo | null;
  /**
   * Where its clones that are plugged in are mounted (each is in `mounted`), by role: the
   * primary first.
   */
  mounted: string[];
  /** Its registered clones that aren't plugged in (retired ones with `retired`). */
  offline: KnownDrive[];
  /**
   * Whether its clones plugged in hold the same export: `None` with fewer than two, or when
   * one couldn't be compared with the vault.
   */
  identical: boolean | null;
  /**
   * Whether a clone plugged in holds changes the vault doesn't have (it's newer than the latest
   * snapshot, or diverged from it).
   */
  unsaved: boolean;
};

/** What renaming a drive would do. */
export type RenamePlan = {
  drive: string;
  root: string;
  from: string;
  to: string;
  /** The volume label it gets, with `label`. */
  label: string | null;
};

export type RenameReport = {
  id: string;
  old_name: string;
  name: string;
  /** The volume label, when it was changed too. */
  label: string | null;
};

export type DriveRecord = {
  id: string;
  name: string;
  export_id: string | null;
  last_mount: string;
  last_seen: Timestamp;
  last_fingerprint: Hash | null;
  /** What the drive is for (see [`crate::fleet`]). */
  role?: Role | null;
  /** The disk it was last seen on: hints for spotting copies and drives erased elsewhere. */
  hardware?: Hardware | null;
  /** Size of its volume when last seen. */
  capacity?: number | null;
  log: DriveLog;
};

/** The disk a drive was seen on. */
export type Hardware = {
  model: string;
  serial?: string | null;
  /** The file system's identifier. FAT and exFAT give every format a new one. */
  volume_uuid?: string | null;
  /** Whole-disk size in bytes. */
  size: number;
};

export type DriveSpeedReport = {
  drive: string;
  /** The stored result. `None`: it hasn't been measured. */
  speed: DriveSpeed | null;
  /** Why that may no longer hold. */
  stale?: Stale | null;
  /** The USB link it's on now, in bits a second. */
  link_bps?: number | null;
};

/** What an unadopted (or re-identified) drive matches. */
export type Recognition = {
  /** Its export state is a stored snapshot. */
  snapshot: SnapshotMatch | null;
  /** A registered drive last seen holding exactly this state. */
  drive_by_content: RegisteredRef | null;
  /** A registered drive last seen on this disk (same serial number). */
  drive_by_hardware: RegisteredRef | null;
};

export type SnapshotMatch = {
  export: string;
  snapshot: SnapshotInfo;
};

export type RegisteredRef = {
  id: string;
  name: string;
  last_seen: Timestamp;
};

/** What giving a drive back a known drive's identity would do. */
export type AdoptAsPlan = {
  drive: string;
  root: string;
  /** The registered drive whose identity it takes. */
  known: DriveRecord;
};

/** What giving a copied drive an identity of its own would do. */
export type ReidentifyPlan = {
  drive: string;
  root: string;
  /** The identity it shares with the drive it was copied from, which keeps it. */
  id: string;
  /** The name it gets. */
  name: string;
};

/**
 * A drive group: the mounted drives that share an export and can be synced together (not
 * archive or retired), plus the export's primary if it's mounted.
 */
export type DriveSet = {
  export_id: string | null;
  export: string | null;
  primary: string | null;
  members: string[];
  /** Mounted members left out: archive or retired. */
  excluded: string[];
};

export type EjectPlan = {
  drives: EjectTarget[];
};

/** A drive ejecting would unmount and power off. */
export type EjectTarget = {
  drive: string;
  root: string;
  /** The other volumes mounted from its disk: ejecting unmounts them too. */
  also_unmounts: string[];
  /** The commands that eject it. */
  commands: string[];
};

export type EjectReport = {
  name: string;
  root: string;
  /** What was run. */
  commands: string[];
  /** Whether the disk was also powered off (otherwise only unmounted). */
  powered_off: boolean;
};

export type ScrubReport = {
  drive: string;
  root: string;
  /** The snapshot of exactly this state, when there is one. */
  snapshot: Hash | null;
  files: number;
  bytes: number;
  /** Files compared with a reference and found intact. */
  verified: number;
  /**
   * Files read without error but with no reference (changed since locallibrary last saw
   * them, or never seen).
   */
  unverified: number;
  damaged: FileProblemOutput[];
  unreadable: FileProblemOutput[];
  missing: FileProblemOutput[];
  /** Tracks whose audio, analysis or artwork is affected. */
  tracks: TrackRef[];
  playlists: string[];
};

/**
 * One track of a set, kept as it was when it went in, so the set outlives library changes and
 * reads without the drive.
 */
export type SetEntryOutput = {
  title: string;
  artist: string;
  /**
   * What tells this version apart from others of the same title (`Extended Mix`), as the
   * library's mix name has it.
   */
  mix_name?: string;
  album?: string;
  label?: string;
  genre?: string;
  isrc?: string;
  /** As the library has it (note name, Camelot or Open Key). */
  key?: string;
  /** 0 when unknown. */
  bpm: number;
  year: number;
  duration_secs: number;
  /** The audio file's path in the library (`/Contents/...`), to find the track again. */
  file?: string | null;
  /** Seconds from the start of the set (from a recording or a timed log). */
  start_seconds?: number | null;
  /**
   * MusicBrainz IDs from the audio file's tags, else from what the analyzers chosen for their
   * roles worked out for it, read from a mounted drive when the set is made, edited or published.
   */
  musicbrainz?: MusicBrainzIds;
  /** Published without naming it: only its place in the set. */
  unnamed?: boolean;
  origin: EntryOrigin;
  /** The session that logged it. */
  session?: string | null;
};

export type RepairReport = {
  drive: string;
  repaired: string[];
  bytes: number;
  /** Files that still differ after being rewritten: the flash itself is failing. */
  failed: Failure[];
  /** Files that were fine by the time of the repair, or had no good copy. */
  skipped: Skip[];
};

export type FsCheckReport = {
  drive: string;
  root: string;
  /** The volume's device (`disk4s1`, `/dev/sdb1`, `E:`). */
  volume: string | null;
  filesystem: string | null;
  command: string;
  /** Whether the file system is consistent (after the repair, when repairing). */
  ok: boolean;
  repaired: boolean;
  /** The tool's report, last lines. */
  output: string[];
  /** What to be wary of: the check hasn't run on this platform before. */
  warnings: string[];
};

export type SpaceReport = {
  drive: string;
  root: string;
  total: number | null;
  free: number | null;
  cluster_size: number;
  /** Largest first. */
  categories: SpaceCategory[];
  /** Largest first, at most 50. */
  loose_audio: LooseFile[];
  /** Files that couldn't be measured (no permission). */
  unreadable: number;
  forecast: Forecast | null;
  /** Whether this drive's export fits on the other drives of its export. */
  fits: DriveFit[];
};

export type SpaceCategory = {
  kind: SpaceKind;
  files: number;
  bytes: number;
};

export type SpaceKind =
  | ("audio" | "analysis" | "artwork" | "databases" | "other")
  /** Player and mixer My Settings. */
  | "settings"
  /** Everything else rekordbox keeps under `PIONEER/`. */
  | "rekordbox_other"
  /** `.locallibrary/undo-copies`: undo copies taken before merges, cleans and edits. */
  | "locallibrary_undo_copies"
  /** The rest of `.locallibrary/` (identity, hash cache). */
  | "locallibrary"
  /** WAV files recorded on the player (`PIONEER REC`, `ALPHATHETA REC`). */
  | "recordings"
  /** `._*`, `.DS_Store`, `.Spotlight-V100`, `.fseventsd`, `Thumbs.db`... */
  | "os_clutter"
  /** `.Trashes`, `$RECYCLE.BIN`: deleted files still using space. */
  | "trash"
  /** Audio files outside the export. */
  | "loose_audio";

export type LooseFile = {
  path: string;
  size: number;
};

export type Forecast = {
  export: string;
  /** Export size in the newest snapshot. */
  library_bytes: number;
  /** Average growth, bytes per 30 days (negative when it shrinks). */
  per_month: number;
  snapshots: number;
  span_days: number;
  /** When the drive runs out of space at that rate (counting the players' headroom). */
  full_around: string | null;
};

export type DriveFit = {
  name: string;
  capacity: number;
  /** The export plus the players' headroom. */
  needed: number;
  fits: boolean;
  mounted: boolean;
};

/** What putting a contact on a drive would write. */
export type ContactPlan = {
  drive: string;
  root: string;
  file: string;
  /** The drive has one already, which is replaced. */
  replaces: boolean;
  /** The playlist made, with `playlist`. */
  playlist: string | null;
};

export type ContactReport = {
  file: string;
  playlist: string | null;
};

export type PlayerIdentity = {
  drive: string;
  /** From OneLibrary (`None`: the drive has no readable OneLibrary database). */
  onelibrary: DbIdentity | null;
  /** rekordbox's own record, if rekordbox set the drive up. */
  rekordbox: RekordboxDevice | null;
};

/** rekordbox's record of the device. */
export type RekordboxDevice = {
  device_id: string;
  device_name: string;
  background_color: string;
  background_color_libplus: string;
  device_filesystem: string;
  backup_pc_name: string;
  backup_date: string;
};

/** What setting the name and colour players show would change. */
export type PlayerPlan = {
  drive: string;
  root: string;
  /** What players show now. */
  now: PlayerIdentity;
  name: string | null;
  colour: number | null;
};

export type TidyPlan = {
  drive: string;
  root: string;
  items: TidyItem[];
  bytes: number;
  /** Space in the trash that `empty_trash` would free. */
  trash_bytes: number;
};

export type TidyItem = {
  /** Relative to the drive root. */
  path: string;
  kind: TidyKind;
  is_dir: boolean;
  files: number;
  bytes: number;
};

export type TidyKind = "apple_double" | "ds_store" | "thumbnails" | "temporary_items" | "spotlight" | "fs_events" | "trash" | "temp_files";

export type TidyReport = {
  removed: number;
  bytes: number;
  failed: Failure[];
};

export type Recording = {
  /** Relative to the drive root. */
  path: string;
  size: number;
  format: WavFormat | null;
  /**
   * Length of the audio, from the WAV header (or the file size when recording was cut off
   * before the header was finalised).
   */
  duration_secs: number | null;
  /** When the file was last written: the end of the recording. */
  modified: Timestamp;
  started: Timestamp | null;
};

export type WavFormat = {
  channels: number;
  sample_rate: number;
  bits: number;
};

/** What collecting recordings would copy (and, with `delete`, delete from the drive). */
export type CollectPlan = {
  drive: string;
  root: string;
  to: string;
  recordings: Recording[];
  bytes: number;
  /** Each is deleted from the drive once its copy is verified. */
  delete: boolean;
};

export type CollectReport = {
  collected: Collected[];
  bytes: number;
  failed: Failure[];
};

export type Collected = {
  recording: string;
  copied_to: string;
  tracklist: string | null;
  deleted: boolean;
};

export type FirmwarePlan = {
  drive: string;
  root: string;
  file: string;
  file_name: string;
  size: number;
  model: FirmwareModel | null;
  /** Update files already in the root; removed with `replace`. */
  existing: string[];
  /**
   * What stops the device from taking the update. Applying refuses while there are any
   * (unless forced).
   */
  problems: string[];
  notes: string[];
};

/** A device's update rules. */
export type FirmwareModel = {
  model: string;
  /** The update file's name starts with this (any case) and ends in `.UPD`. */
  prefix: string;
  filesystems: FsKind[];
  /** Only one update file may be on the drive. */
  single_file: boolean;
  /** Which socket to use, where the guide says. */
  port: string | null;
};

export type FirmwareReport = {
  written: string;
  removed: string[];
};

/** The update files removing them would delete from a drive's root. */
export type FirmwareRemovePlan = {
  drive: string;
  root: string;
  files: string[];
  bytes: number;
};

export type ProvisionPlan = {
  steps: string[];
  /** The format's plan, when formatting (its `identity` confirms the disk on apply). */
  format: FormatPlan | null;
  /** Its own warnings; the format's are in `format.warnings` (the plan's `warnings` has both). */
  warnings: string[];
};

export type ProvisionReport = {
  format: FormatReport | null;
  drive: DeviceInfo | null;
  copy: SyncReport | null;
  settings: ApplyReport | null;
  player: PlayerIdentity | null;
  verify: ScrubReport | null;
  eject: EjectReport | null;
  /** Where it stopped, when a step failed (the steps before it stay done). */
  stopped: StepError | null;
};

export type StepError = {
  step: string;
  kind: string;
  message: string;
};

/** A job's plan: its steps, in the order they run (see the module docs). */
export type JobPlan = {
  /** The drives it's about. */
  targets: JobDrive[];
  /** Every step, including the ones that won't run (`runs: false`, with the reason). */
  steps: JobStep[];
};

/** A drive a job is about. */
export type JobDrive = {
  name: string;
  root: string;
};

/** One step of a job's plan. */
export type JobStep = {
  step: StepKind;
  /** What it does, in a few words. */
  title: string;
  /** Whether it runs when the plan is applied; when it doesn't, `reason` says why. */
  runs: boolean;
  reason?: string | null;
  /**
   * What it will change, in a line each; the pull step also names the drives the vault holds
   * already, which it leaves alone. A step after one that writes to the same drive is planned
   * on the drive as it is now, and planned again when it runs.
   */
  summary: string[];
  warnings: string[];
  /** It deletes or overwrites something. */
  destructive: boolean;
  /** The plans of the operations it runs, as their `*.plan` methods return them. */
  plans?: unknown[];
};

/** What applying a job's plan did. */
export type JobReport = {
  /** The steps that ran, in order (a step that failed part of the way is here with what it did). */
  steps: StepReport[];
  /** The step that failed, which stopped the job. The steps before it stay done. */
  stopped?: StepError | null;
  /** The check found problems, so the job stopped before ejecting the drives. */
  problems: boolean;
  /** The check's report, when it ran. */
  check?: CheckReport | null;
};

/** What one step did. */
export type StepReport = {
  step: StepKind;
  /** What it did, in a line each. */
  done: string[];
  /** Warnings that came up as it ran (the plan's own aside). */
  warnings: string[];
  /** Each operation's report, as its `*.apply` method returns it. */
  reports: unknown[];
};

/** What `master.db` holds, in numbers. */
export type CollectionInfo = {
  /** The `master.db`. */
  path: string;
  /** Size of `master.db`, and of its WAL when there is one. */
  bytes: number;
  /** Size of its WAL, when there is one. */
  wal_bytes: number | null;
  /** `djmdProperty.DBVersion`, when there is one. */
  db_version: string | null;
  /** Tracks, playlists and the rest, counted. */
  summary: LibrarySummary;
  /** History lists. */
  history_lists: number;
  /** Paths of intelligent playlists (not evaluated, so listed empty). */
  smart_playlists: string[];
  /** Hot cues. */
  hot_cues: number;
  /** Memory cues that aren't loops. */
  memory_cues: number;
  /** Loops, hot or memory. */
  loops: number;
  /** My Tag categories. */
  tag_categories: number;
  /** My Tags. */
  tags: number;
  /** Tracks with at least one My Tag. */
  tagged_tracks: number;
};

/**
 * Everything `collection.library` returns: counts, the library (tracks, playlists, history), cues
 * by track and My Tags.
 */
export type CollectionView = {
  info: CollectionInfo;
  library: Library;
  cues: Record<string, never>;
  tags: TagCategory[];
};

/** A My Tag category (`Genre`, `Situation`) and its tags. */
export type TagCategory = {
  /** What it's called. */
  name: string;
  /** Its tags, in rekordbox's order. */
  tags: TagEntry[];
};

/** A My Tag and the tracks that have it. */
export type TagEntry = {
  /** What it's called. */
  name: string;
  /** Its tracks' ids, in rekordbox's order. */
  track_ids: number[];
};

/**
 * [`collection_diff`]: `diff.added_*` is what the drive lacks, `diff.removed_*` what only the
 * drive has, and changed tracks are details the collection has since changed (or the drive was
 * edited).
 */
export type DriveDiff = {
  /** Collection tracks found on the drive by their file. */
  matched_by_file: number;
  /** Found by ISRC, or artist, title and length. */
  matched_by_details: number;
  /**
   * Collection tracks only a loose match (title alone, or similar words) finds on the drive;
   * counted as missing from it.
   */
  uncertain: TrackRef[];
  diff: PlaylistDiff;
};

export type CollectionExportPlan = {
  /** The `master.db` exported (empty for a plugin's library source). */
  collection: string;
  /** The plugin's library source written instead, `<plugin>:<source>`. */
  source?: string | null;
  target: string;
  target_root: string;
  /**
   * The playlists chosen (a queue's: the playlist it's written as); empty for the whole
   * collection.
   */
  playlists: string[];
  /** The queue exported instead of the collection's playlists. */
  queue?: QueueExport | null;
  tracks: number;
  /** Playlists exported (not counting folders). */
  playlist_count: number;
  /** Size of the exported library's files. */
  library_bytes: number;
  copies: FileCopy[];
  copy_bytes: number;
  /** Files on the target the exported library doesn't use. */
  deletes: FileCopy[];
  delete_bytes: number;
  unchanged: number;
  /**
   * Audio files to copy that are online only in Dropbox or Google Drive: copying downloads
   * them.
   */
  downloads: number;
  download_bytes: number;
  /** Tracks left out because their audio isn't on this computer ("Artist - Title"). */
  missing: string[];
  /**
   * Tracks whose analysis or artwork Cloud Library Sync hasn't finished bringing to this
   * computer.
   */
  syncing: string[];
  /**
   * Tracks with an analysis file that can't be read, or (from a plugin's source) whose cues,
   * beat grid or waveform can't be written: exported without it.
   */
  unreadable: string[];
  /**
   * The target holds a library that wasn't exported from the collection, or files the export
   * removes though it holds no export.
   */
  replaces_export: boolean;
  /**
   * The folder exported to was made for this export (see
   * [`crate::api::collection_export_plan`]): a caller that doesn't apply the plan takes it away.
   */
  made_folder: boolean;
  /**
   * What the target holds that the export replaces and only it has (history lists players
   * recorded, changes since the last export): saved in the vault first.
   */
  unsaved: Unsaved | null;
  /**
   * Space the export needs on the target: the files it copies, its new databases, the undo copy
   * of what it replaces, and the online-only files it downloads when their cloud folder is on
   * the same disk.
   */
  needed_bytes: number;
  free_space: number | null;
  fits: boolean;
  warnings: string[];
  /**
   * Intelligent playlists exported with a smart rule for the target (see [`crate::smart`]),
   * which `smart apply` keeps up to date: kept in the vault once the export is applied.
   */
  smart: SmartPlaylist[];
};

export type CollectionExportReport = {
  tracks: number;
  playlists: number;
  copied: number;
  copied_bytes: number;
  deleted: number;
  deleted_bytes: number;
  /** OneLibrary cue rows made from the analysis files. */
  cues: number;
  /** Tracks with My Tags. */
  tagged_tracks: number;
  fingerprint: Hash | null;
  /**
   * The target's state, saved in the vault before the export (see
   * [`CollectionExportPlan::unsaved`]).
   */
  saved: SnapshotInfo | null;
  /** The undo copy of what the export replaced (its databases, analysis and artwork). */
  undo_copy: string | null;
};

/** The accounts a vault keeps and the accesses plugins were given to them, as hosts show them. */
export type Accounts = {
  /**
   * Those it keeps, in the order they were first signed in, then those signed out that plugins
   * had access to.
   */
  accounts: VaultAccount[];
  accesses: Access[];
  /**
   * The access plugins had to accounts before they were signed out, until it's restored or
   * reset.
   */
  remembered?: Access[];
  /** Automatically Restore Access, for all accounts and for each with a setting of its own. */
  restore_automatically?: AutoRestore[];
};

/** An account a vault keeps, as hosts show it: never a token. */
export type VaultAccount = {
  type: string;
  /** The account plugin it was signed in through. */
  plugin: string;
  /** Its id at the service. */
  subject: string;
  /** What it's shown as. */
  name: string;
  /** What the service gave, as it names them. */
  scopes: string[];
  /**
   * When its access token expires, when the service said: it's refreshed before then when it
   * can be.
   */
  expires?: Timestamp | null;
  /** It's refreshed without signing in again. */
  refreshes: boolean;
  /**
   * When it signs itself out, when it does: as its access token expires when it isn't
   * refreshed, else as its refresh token runs out, when the service said. Front ends warn
   * within [`crate::plugin::WARN_DAYS`] of it.
   */
  signs_out?: Timestamp | null;
  /** Its tokens are kept (the keychain may have lost them). */
  signed_in: boolean;
};

/** The scopes of an account a plugin was given. */
export type Access = {
  /** 8 lowercase hex digits, which `{account:<type>/<id>}` names it by. */
  id: string;
  /** The plugin given it. */
  plugin: string;
  type: string;
  account: AccountId;
  /** What the account is shown as, kept so an access remembered of one signed out still says. */
  name: string;
  /** The type's scopes, by name. */
  scopes: string[];
  /** It's the plugin's default for the type: `{account:<type>}` names it. */
  default: boolean;
  /**
   * The scopes (by name) the user declined when the plugin asked for them, or a sign-in for it
   * asked the service for and the service didn't give all they ask, until it's given them
   * again: the plugin isn't asked about them till then. Those it needs are in `scopes` too, and
   * still can't be used.
   */
  declined?: string[];
};

/**
 * Automatically Restore Access, on or off: for one account, or (`account` none) for all those
 * without a setting of their own.
 */
export type AutoRestore = {
  account?: AccountId | null;
  on: boolean;
};

/** A sign-in to an account of a type, waiting for the browser, or for the user's keys. */
export type AccountSignIn = {
  /**
   * Finishes it: [`Plugins::finish_account_sign_in`] or
   * [`Plugins::finish_account_sign_in_with_url`], or with keys
   * [`Plugins::finish_account_sign_in_with_keys`].
   */
  id: string;
  type: string;
  /** What the account type is called (`Mixcloud`), from its plugin's manifest. */
  title: string;
  /** The account plugin signing in. */
  plugin: string;
  /** Open this in the browser: the service's sign-in page, or where the user gets the keys. */
  url: string;
  /** Where the browser comes back to, when it signs in there. */
  redirect_uri?: string | null;
  /** The keys to enter, by name, and what each is called, when it's signed in to with keys. */
  keys?: { [key: string]: string };
  /**
   * The user names the account, since its type's keys don't say who they're for: the sign-in
   * finishes with its name besides the keys.
   */
  named?: boolean;
};

/** What signing in to an account of a type did. */
export type AccountSignedIn = {
  type: string;
  /** The account plugin it was signed in through. */
  plugin: string;
  /** Its id at the service. */
  subject: string;
  /** What it's shown as. */
  name: string;
  /** What the service gave, as it names them. */
  scopes: string[];
  /**
   * When its access token expires, when the service said: it's refreshed before then when it
   * can be.
   */
  expires?: Timestamp | null;
  /** It's refreshed without signing in again. */
  refreshes: boolean;
  /**
   * When it signs itself out, when it does: as its access token expires when it isn't
   * refreshed, else as its refresh token runs out, when the service said. Front ends warn
   * within [`crate::plugin::WARN_DAYS`] of it.
   */
  signs_out?: Timestamp | null;
  /** Its tokens are kept (the keychain may have lost them). */
  signed_in: boolean;
  /**
   * The account it was to sign in again, when the browser signed in to another: that one is
   * kept too, and this one as it was. The plugin it was for isn't given access to it.
   */
  instead_of?: string | null;
  /** The access it gave the plugin it was signed in for, if it was. */
  access?: Access | null;
  /**
   * The scopes (by name) asked for that plugin that the service didn't give all they ask:
   * those it can do without aren't in its access.
   */
  declined?: string[];
  /**
   * The access plugins had to it before it was signed out that signing in gave back: as the
   * sign-in said to, or Automatically Restore Access did, or the plugin it was for had.
   */
  restored?: Access[];
  /**
   * What's still remembered of the access plugins had to it, for front ends to ask about:
   * restoring it all, choosing from it, or resetting it (see [`Plugins::restore_access`]).
   */
  remembered?: Access[];
};

/** What signing out of an account of a type did. */
export type AccountSignedOut = {
  type: string;
  /** The account plugin it was signed in through. */
  plugin: string;
  /** Its id at the service. */
  subject: string;
  /** What it's shown as. */
  name: string;
  /** What the service gave, as it names them. */
  scopes: string[];
  /**
   * When its access token expires, when the service said: it's refreshed before then when it
   * can be.
   */
  expires?: Timestamp | null;
  /** It's refreshed without signing in again. */
  refreshes: boolean;
  /**
   * When it signs itself out, when it does: as its access token expires when it isn't
   * refreshed, else as its refresh token runs out, when the service said. Front ends warn
   * within [`crate::plugin::WARN_DAYS`] of it.
   */
  signs_out?: Timestamp | null;
  /** Its tokens are kept (the keychain may have lost them). */
  signed_in: boolean;
  /** The service was told to forget its tokens (it has a revocation endpoint, which answered). */
  revoked: boolean;
};

/** A plugin, as `plugin list` and the sidecar's `plugins.list` show it. */
export type Listed = {
  id: string;
  name: string;
  version: string;
  capabilities: CapabilityInfo[];
  /** The account types it asks for (`accounts`). */
  accounts: string[];
  /**
   * What it adds: its account types by type, its commands, destinations, operations, panels,
   * analyzers, checks, providers, schedules, services, library sources and themes by name, the
   * events it listens for, its export and import formats and its settings' keys.
   */
  account_types: string[];
  commands: string[];
  destinations: string[];
  events: string[];
  operations: string[];
  panels: string[];
  analyzers: string[];
  checks: string[];
  exporters: string[];
  importers: string[];
  providers: string[];
  schedules: string[];
  services: string[];
  sources: string[];
  themes: string[];
  settings: string[];
  /**
   * The keys of its `directory` settings whose folder it may upload any file from (see
   * [`uploads_from`]).
   */
  uploads_from: string[];
  /** It's running now: plugins start when they're first used, and stop once they're idle. */
  running: boolean;
  /**
   * Why it's left out, if it is: what it clashes with. Then nothing it adds can be used. Only
   * the sidecar lists these: the command line says why as it starts.
   */
  left_out: string | null;
  /**
   * Why its flags hold it back, as the flags cache last knew (never asked for this): it's
   * checked when a command first reaches it.
   */
  held_back: string | null;
};

/** A capability a plugin asks for, what it lets the plugin do, and why the plugin says it needs it. */
export type CapabilityInfo = {
  capability: Capability;
  /** In plain words. */
  means: string;
  /** The plugin's own words, from its manifest. */
  reason: string;
  /**
   * It's off until the user agrees to it on its own, with `capabilities.<name>` among the
   * plugin's settings, apart from the rest.
   */
  agreed_apart: boolean;
};

export type Capability = string;

/**
 * A plugin in full, as `plugin info` and the sidecar's `plugins.describe` show it: its manifest
 * (with the JSON Schemas of its params and options, to draw forms from), what its capabilities
 * let it do, its settings now, and the access it has to your accounts.
 */
export type Described = {
  manifest: Manifest;
  capabilities: CapabilityInfo[];
  settings: { [key: string]: unknown };
  /**
   * Whether each secret setting is set, never what it is; `null` for each when the keychain
   * can't say (see `secrets_unknown`).
   */
  secrets: { [key: string]: boolean | null };
  /** Why the keychain can't say, when it can't: the rest is answered all the same. */
  secrets_unknown?: string | null;
  /**
   * Its access to the accounts the vault keeps, of the types it asks for (`manifest.accounts`)
   * or any other.
   */
  accesses: Access[];
  running: boolean;
};

/**
 * Read tolerantly: a key this side doesn't know is left out (see [`Manifest::unknown`]), and a
 * manifest locallibrary ships may have none, which its build checks.
 */
export type Manifest = {
  /** The JSON Schema editors check it with (`manifest.schema.json`). Nothing else reads it. */
  $schema?: string | null;
  /** Lowercase letters, digits, `-` and `_`, starting with a letter. */
  id: string;
  /** The plugin's name, as hosts show it to the user. Not empty. */
  name: string;
  /** The plugin's version (semver). */
  version: string;
  /** The protocol versions it speaks, as a semver requirement (`^0.3`). */
  protocol: string;
  /**
   * A feature flag it needs on, by its key in the repository's `flags/catalog/`
   * (`youtubeDestination`): while it's off for whoever is signed in, the host leaves the plugin
   * out and says why.
   */
  flag?: string | null;
  /**
   * A kill switch, by its key there (`pauseMusicbrainzLookups`): while it's on, the host leaves
   * the plugin out.
   */
  kill_switch?: string | null;
  /** What it may call back for, each with why (see [`Capability`]). */
  capabilities: Capabilities;
  /** The account types it asks for, and the scopes of each it needs. */
  accounts?: AccountNeed[];
  /** What it adds to locallibrary, by kind (see [`Contributions`]). */
  contributes: Contributions;
  /** How often the host may send `net/fetch` requests to some of the hosts it talks to. */
  net?: NetLimit[];
  /**
   * The Lexicon documents of the record types its `atmosphere:write:` capabilities name, as
   * their authorities publish them, and of the definitions they refer to.
   */
  lexicons?: unknown[];
};

/** The capabilities a manifest asks for, in its order, each with why. */
export type Capabilities = CapabilityNeed[];

/**
 * A capability a manifest asks for, and why: the reason is shown wherever someone decides whether
 * to trust the plugin (`plugin info`, `plugin check`, the prompt before it first runs).
 */
export type CapabilityNeed = {
  /** What it may do. */
  capability: Capability;
  /** Why it needs to, in the plugin's own words: never blank. */
  reason: string;
};

/**
 * `accounts`: an account type a plugin asks for, the scopes of it it needs and why, and those
 * it can do without.
 */
export type AccountNeed = {
  /** The account type (`google`), which an account plugin provides. */
  type: string;
  /** The type's scopes it needs, by name (`youtube-upload`). */
  scopes: string[];
  /** Why it needs them, shown when the user gives it access. */
  reason: string;
  /** Scopes it asks for besides, which the user may leave out. */
  optional?: OptionalScopes[];
};

/**
 * `"optional": [{ "scopes": ["read"], "reason": "..." }]`: scopes a plugin can do without, and what
 * they're for.
 */
export type OptionalScopes = {
  /** The type's scopes, by name. */
  scopes: string[];
  /** What they're for, shown when the user is asked for them. */
  reason: string;
};

/**
 * What a plugin adds to locallibrary (`contributes`): its hooks, by family, and its settings.
 * Hosts draw each one their own way. Each is empty unless the manifest says.
 */
export type Contributions = {
  /**
   * The account types it provides: how to sign in to a service, and what each of its scopes
   * lets a plugin do there. A plugin that provides one is an account plugin, which adds nothing
   * else.
   */
  account_types: AccountType[];
  /** The commands it adds, run with `command/run`: each answers any JSON, or a view to draw. */
  commands: Command[];
  /**
   * Where it keeps things for the user somewhere else: copies of the vault (`vault`), or sets
   * it publishes (`set`).
   */
  destinations: Destination[];
  /** What it's told of as it happens (`event/notify`). */
  events: Listener[];
  /** The changes it plans as edits (`op/plan`), which the host confirms and applies. */
  operations: Operation[];
  /** What it shows under a track's details (`panel/render`). */
  panels: Panel[];
  /**
   * The values it works out for each track from its audio (`track/analyze`), which the host
   * keeps as columns.
   */
  analyzers: Analyzer[];
  /**
   * What it finds on a drive (`check/run`), and says about a plan before it's applied
   * (`plan/check`).
   */
  checks: Check[];
  /**
   * The formats of other programs it writes a drive's export, a set or a mix in, on this
   * computer (`export/write`).
   */
  exporters: Exporter[];
  /**
   * The files of other programs it reads what they kept about tracks, and the plays they
   * logged, from (`import/read`).
   */
  importers: Importer[];
  /**
   * What it finds for tracks, such as cover art or tags (`provide/candidates`), for the user to
   * choose from.
   */
  providers: Provider[];
  /** Its commands this computer's scheduler runs every few hours, once the user turns each on. */
  schedules: Schedule[];
  /** What it keeps running while a host is open (`service/start`), once the user turns it on. */
  services: Service[];
  /**
   * The exports it reads from somewhere on this computer (`library/read`), which the host
   * builds a drive from.
   */
  sources: LibrarySource[];
  /** Its themes: colours for hosts to draw in. */
  themes: Theme[];
  /**
   * Its settings, which the host stores and shows, and gives its hooks in `context.settings`
   * (all but secrets).
   */
  settings: Setting[];
};

/**
 * `contributes.account_types`: an account type, signed in to in the browser, or by entering
 * keys (`"kind": "keys"`). Its OAuth fields are an account type's signed in to in the browser,
 * and only its; `keys`, `keys_url` and `authorization` are one's signed in to with keys, and only
 * its.
 */
export type AccountType = {
  /** The account type it provides (`google`), which other account plugins may provide too. */
  type: string;
  /** The service as the user sees it named (`Google`), when signing in and in messages about it. */
  title: string;
  /** How it's signed in to: in the browser unless it says. */
  kind?: SignIn;
  /** The service's authorization endpoint, where the browser signs in (https). */
  authorize_url?: string | null;
  /**
   * Its token endpoint, where the host trades the browser's code for tokens and refreshes
   * them (https). An account type signed in to in the browser has this or `token_exchange`.
   */
  token_url?: string | null;
  /**
   * Local Network's token exchange for its service, in `token_url`'s place. It signs people in as
   * Local Network, so only plugins locallibrary ships may name it until plugins install from a
   * reviewed registry, and its server signs in only the account types it lists.
   */
  token_exchange?: string | null;
  /**
   * Its client at the service: a public one, without a secret, or Local Network's, whose
   * secret the token exchange holds.
   */
  client_id?: string | null;
  /** Where its tokens are revoked at signing out (RFC 7009), when the service has one (https). */
  revoke_url?: string | null;
  /** Where its access token goes in a request: `Authorization: Bearer <token>` unless it says. */
  token?: TokenPlace;
  /**
   * The port on 127.0.0.1 the browser comes back to, for a service that compares the redirect
   * URI with the one its client was registered with. Any free port otherwise.
   */
  redirect_port?: number | null;
  /** The service's scopes every sign-in asks for, as the service names them (`openid`). */
  always?: string[];
  /**
   * Where the host asks the service who signed in. One signed in to with keys may leave it
   * out: the user names the account then.
   */
  whoami?: Whoami | null;
  /**
   * The authorize params that sign in again as one account the host knows (`login_hint =
   * "{subject}"`): their values may name it only as [`SUBJECT_PLACEHOLDER`].
   */
  one_account?: { [key: string]: string };
  /**
   * The authorize params that sign in to another account than those the browser has
   * (`"prompt": "select_account"`).
   */
  another_account?: { [key: string]: string };
  /**
   * The authorize params every sign-in sends besides (`"access_type": "offline"`), none of
   * `one_account`'s or `another_account`'s.
   */
  params?: { [key: string]: string };
  /** The keys the user enters, by name (`access`), which the service gave them. */
  keys?: { [key: string]: Key };
  /** Where the user gets them (https). */
  keys_url?: string | null;
  /**
   * The `Authorization` header's value they make in a request (`LOW {access}:{secret}`), each
   * key named in braces.
   */
  authorization?: string | null;
  /** What a plugin may be given access to, by name (`youtube-upload`). */
  scopes?: { [key: string]: Scope };
};

/** How an account of a type is signed in to. */
export type SignIn =
  /** In the browser, with OAuth 2: `oauth`. */
  | "oauth"
  /** By entering the keys the service gave the user: `keys`. */
  | "keys";

/**
 * Where an account type's access token goes in a `net/fetch` request: `"token": { "scheme":
 * "OAuth" }` or `"token": { "query": "access_token" }`. The request names the account there, and
 * only there.
 */
export type TokenPlace =
  /** The `Authorization` header, as this scheme and the token (`OAuth <token>`). */
  | {
    scheme: string;
  }
  /**
   * This query parameter's value (`?access_token=<token>`), for a service that takes it only
   * there (Mixcloud).
   */
  | {
    query: string;
  };

/**
 * `"whoami": { "url": "...", "subject": "/sub", "name": "/email" }`: the endpoint the host gets with a
 * new access token, or keys just entered, and JSON pointers into its answer.
 */
export type Whoami = {
  /** Where (https). */
  url: string;
  /** The account's id at the service, which tells two accounts apart (`/sub`). */
  subject: string;
  /** What the account is shown as (`/email`). */
  name: string;
};

/** `contributes.account_types[].keys.<name>`: a key the user enters. */
export type Key = {
  /** What it's called where the user gets it (`S3 access key`). */
  title: string;
};

/** `contributes.account_types[].scopes.<name>`: one thing a plugin may do with an account. */
export type Scope = {
  /** What it lets a plugin do, in a few words, as the user is asked to allow it. */
  title: string;
  /**
   * The service's scopes it asks for at signing in, as the service names them. None for a
   * scope only locallibrary knows, which the service's own scopes already allow.
   */
  asks?: string[];
  /** The requests it covers: the only ones the host fills the account's token into for it. */
  requests: ScopeRequest[];
};

/**
 * `{ method = "POST", url = "https://www.googleapis.com/upload/youtube/v3/videos*" }`: requests
 * with this method to this URL, or to any URL starting with it when it ends in `*`. The URL is
 * written as it's read (`https://a.com/*`, not `https://a.com*`), so the start it names is a whole
 * host.
 */
export type ScopeRequest = {
  /** `GET`, `HEAD`, `POST`, `PUT`, `PATCH` or `DELETE`. */
  method: string;
  /** An https:// URL, or the start of one ending in `*`, written as it's read. */
  url: string;
};

/** Run with `command/run`. */
export type Command = {
  /**
   * What requests name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other command's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** What it answers: `headless` for any JSON, `view` for a view to draw. */
  mode: Mode;
  /** Where hosts offer it (see [`Where`]). */
  where: Where[];
  /**
   * Planned first: the host asks for a dry run, shows its plan ([`CommandPlan`]) and runs it
   * only once the user confirms.
   */
  plan?: boolean;
  /**
   * Running it takes a while: hosts show its progress and offer to stop it, and give it longer
   * to stop once asked before they kill the plugin.
   */
  long_running?: boolean;
  /** A JSON Schema for its params (an object). */
  params?: unknown;
  /** Its own place on the command line (see [`Operation::cli`]). */
  cli?: string | null;
};

/** What a command answers. */
export type Mode =
  /** Answers any JSON, shown as it is (`--json`) or not at all. */
  | "headless"
  /** Answers a [`crate::View`]. */
  | "view";

/**
 * Where a host offers a command or an operation: in the menu of the tracks selected, of a
 * playlist, or of a drive; or, for a command alone, with what's about rekordbox's collection on
 * this computer rather than a drive (`collection`). A host's palette has every one.
 */
export type Where =
  /** In the menu of the tracks selected. */
  | "track"
  /** In a playlist's menu. */
  | "playlist"
  /** In a drive's menu. */
  | "drive"
  /**
   * About this computer's rekordbox collection, not a track, a playlist or a drive: run without
   * one (a backup of the collection, say). Commands only: an operation edits a drive.
   */
  | "collection";

/**
 * `contributes.destinations`: somewhere the user copies their vault to (`vault`), or
 * publishes sets at (`set`).
 */
export type Destination = {
  /**
   * What requests name it by (`destination`): lowercase letters, digits, `-` and `_`, starting
   * with a letter, 64 characters at most, and no other destination's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** What it keeps: `vault` or `set`. */
  kind: DestinationKind;
};

/** What a destination keeps. */
export type DestinationKind =
  /** Copies of the vault: `blobs/*` and `manifest/*`. */
  | "vault"
  /** Sets, published: `set/publish`. */
  | "set";

/** `contributes.events`: what the plugin is told of (`event/notify`). */
export type Listener = {
  /** The events, none listened for twice, each needing its capability. */
  on: EventName[];
};

/**
 * What a host tells plugins of: a closed list, each needing a capability (see
 * [`EventName::capability`]).
 */
export type EventName =
  /** A drive was plugged in. */
  | "drive.mounted"
  /** A drive was unplugged. */
  | "drive.unmounted"
  /** A drive's databases or its locallibrary state changed (`payload.changed` says which). */
  | "drive.changed"
  /**
   * A drive was saved into the vault as a new snapshot (`payload.history_lists`: the
   * history lists the vault lacked).
   */
  | "drive.pulled"
  /** A drive back from a set was saved beside its export's newest snapshot. */
  | "set.returned"
  /** A request to the sidecar finished (`payload.method`, `payload.ok`). */
  | "job.finished"
  /** A plan was applied (`payload.operation`, `payload.summary`). */
  | "plan.applied"
  /** rekordbox's library on this computer changed: its `master.db` was written. */
  | "collection.changed"
  /** rekordbox started on this computer. */
  | "rekordbox.started"
  /**
   * rekordbox quit on this computer, when it rotates its own `master.backup*.db`: a good time
   * for a collection backup.
   */
  | "rekordbox.quit";

/**
 * Planned with `op/plan`, applied by the host, which works out from the edits whether it's
 * destructive.
 */
export type Operation = {
  /**
   * What requests name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other operation's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** Where hosts offer it (see [`Where`]). */
  where: Where[];
  /** Planning takes a while: the host shows progress. */
  long_running: boolean;
  /** A JSON Schema for its params (an object). */
  params?: unknown;
  /**
   * Its own place on the command line, rather than `locallibrary <plugin> <name>`: a
   * top-level command (`clean`), or one in a group of the host's (`playlist import`). One
   * starting with `export` or `import` is refused: those are a noun's.
   */
  cli?: string | null;
};

/**
 * Shown under a track's details, as `panel/render` answers for the track. Hosts ask for it as
 * the user comes to a track, so it answers quickly, reading only what it needs.
 */
export type Panel = {
  /**
   * What requests name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other panel's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** What it's shown with: a track, unless it says. */
  where: Where;
};

/** Run with `track/analyze`; its fields become columns. */
export type Analyzer = {
  /**
   * What `track/analyze` names it by: lowercase letters, digits, `-` and `_`, starting with a
   * letter, 64 characters at most, and no other analyzer's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /**
   * Its own version: the host keeps its values by it, so a new one works them out again. Bump
   * it whenever the values would change.
   */
  version: string;
  /**
   * Its fields by name (named as it is), with the type of each: the columns it fills, a field at
   * least, and none that another analyzer has.
   */
  fields: { [key: string]: FieldType };
  /**
   * Which of its fields has each role it answers (`"bpm": "bpm"`): what the host reads for
   * that role (see [`Role`]).
   */
  roles?: { [key: string]: string };
  /**
   * How hosts show some of its fields, by field (`"display": { "lufs": { "unit": "LUFS" } }`): in the
   * player's columns, `track show` and the mix report.
   */
  display?: { [key: string]: FieldDisplay };
};

/** A field's type, as the manifest declares it: what its values are. */
export type FieldType =
  /** A number, finite; an integer is one too. */
  | "number"
  /** A whole number. */
  | "integer"
  /** A string. */
  | "string"
  /** True or false. */
  | "boolean"
  /** A list of strings. */
  | "string[]"
  /** A beat grid (feature `analysis`, see [`crate::Output`]). */
  | "beats"
  /** A song structure: the mood and the phrases (feature `analysis`). */
  | "phrases"
  /** A waveform in three bands, in a blob (feature `analysis`). */
  | "waveform";

/**
 * How hosts show a field's values, each part optional. Without them a number shows to two
 * places at most (trailing zeros left out), a list joined with commas, a boolean as yes or no.
 */
export type FieldDisplay = {
  /** Said after a value (`LUFS`); a `db` format's is `dB` unless it says. */
  unit?: string | null;
  /** A number's decimal places, 0 to 6. */
  precision?: number | null;
  /**
   * What its values are, for hosts to show them as such: `key` for a string field, the others
   * for a number or an integer.
   */
  format?: FieldFormat | null;
  /** How wide its column is in the player, in cells (1 to 40); for a `meter`, how long it is. */
  width?: number | null;
};

/** What a field's values are, for hosts to show them as such. */
export type FieldFormat =
  /** A key (a string), as the host shows keys. */
  | "key"
  /** Seconds (a number), as minutes and seconds (`3:07`, `1:02:03`). */
  | "duration"
  /** Decibels (a number), signed (`+0.4 dB`, `-8.2 dB`). */
  | "db"
  /** A fraction (a number, 0 to 1) as a percentage (`85%`; no decimal places unless it says). */
  | "percent"
  /** A fraction (a number, 0 to 1) as a bar, `width` cells long (8 unless it says). */
  | "meter";

/**
 * Run with `check/run` on a drive along with locallibrary's own checks, and with `plan/check`
 * before a plan is applied: as its `when` says.
 */
export type Check = {
  /**
   * What requests name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other check's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** It runs unless the user turns it off; otherwise, once they turn it on. */
  default_on: boolean;
  /**
   * When it runs: with the check before a set and doctor (`check`, the default), and before a
   * plan is applied (`apply`: a guard).
   */
  when: When[];
};

/** When a check runs. */
export type When =
  /** With locallibrary's check before a set and doctor (`check/run`). */
  | "check"
  /** Before a plan is applied (`plan/check`): a guard. */
  | "apply";

/** Run with `export/write`. */
export type Exporter = {
  /**
   * The format it writes, which requests name it by (`exporter`): lowercase letters, digits,
   * `-` and `_`, starting with a letter, 64 characters at most, and no other exporter's.
   */
  format: string;
  /** What hosts show it as. */
  title: string;
  /**
   * The file it writes ends in this: lowercase letters and digits, without the dot (`nml`).
   * Either this or `folder`.
   */
  extension?: string | null;
  /** It writes a folder. */
  folder: boolean;
  /** A JSON Schema for its options (an object). */
  options?: unknown;
  /**
   * What it writes out [default: a drive's export]: one source (`"set"`), or a list of them
   * (`["drive", "set", "mix"]`) for an exporter that writes each out the same way.
   */
  source?: ExportSources;
};

/** What an exporter writes out, as its manifest says it: one source, or a list. */
export type ExportSources =
  /** One source (`"set"`). */
  | ExportFrom
  /** A list of them, each once (`["drive", "set"]`). */
  | ExportFrom[];

/** What an exporter writes out. */
export type ExportFrom =
  /** A drive's export. */
  | "drive"
  /** A set the DJ declared (`locallibrary sets`). */
  | "set"
  /** A recorded mix's tracklist, as `locallibrary mix` found it. */
  | "mix";

/**
 * Run with `import/read` on a file the user names: the host finds what it read on a drive and
 * plans the edits itself, so it needs no capability to plan one.
 */
export type Importer = {
  /**
   * The format it reads, which requests name it by (`importer`): lowercase letters, digits,
   * `-` and `_`, starting with a letter, 64 characters at most, and no other importer's.
   */
  format: string;
  /** What hosts show it as. */
  title: string;
  /**
   * The file it reads usually ends in this: lowercase letters and digits, without the dot
   * (`nml`).
   */
  extension?: string | null;
  /** A JSON Schema for its options (an object). */
  options?: unknown;
  /** What it reads: what of a track's (and the plays) the host takes from it. */
  provides: ImportKind[];
};

/** What an importer reads. */
export type ImportKind =
  /** A track's key and BPM. */
  | "fields"
  /** A track's hot cues, memory cues and loops. */
  | "cues"
  /** My Tags. */
  | "tags"
  /** What played, as sessions. */
  | "sessions";

/**
 * Asked with `provide/candidates` for what it has for tracks, of its kind: the host offers the
 * user every provider's, and makes the edits chosen itself. It's given the tracks' tags, which
 * takes `library:read`, and needs no capability to plan an edit.
 */
export type Provider = {
  /**
   * What requests name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other provider's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** What it finds: `artwork` or `metadata`. */
  kind: ProviderKind;
};

/** `contributes.schedules`: a command of the plugin's own, run every `every_hours`. */
export type Schedule = {
  /**
   * What it's called among the plugin's schedules: its switch is the setting
   * `schedules.<name>`.
   */
  name: string;
  /** What the user reads beside that switch. */
  title: string;
  /**
   * One of its commands, about the collection alone (no drive is named), not planned first
   * (nobody is there to confirm a plan) and requiring no params (none are given).
   */
  command: string;
  /** Hours between runs, 1 to 24. */
  every_hours: number;
};

/**
 * Started with `service/start` by a host that stays open (the player, the sidecar, the `watch`
 * agent), once the user has turned it on (its plugin's setting `services.<name>`), never by a
 * command run once.
 */
export type Service = {
  /**
   * What requests name it by, and its setting (`services.<name>`): lowercase letters, digits, `-`
   * and `_`, starting with a letter, 64 characters at most, and no other service's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
};

/**
 * Read with `library/read`, a page at a time, for the host to build a drive from. It's given the
 * folders the user chooses for it, which takes `fs:read`.
 */
export type LibrarySource = {
  /**
   * What requests name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other source's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** A JSON Schema for its options (an object). */
  options?: unknown;
};

/**
 * `contributes.themes`: a theme's colours, by the names of [`theme::TOKENS`] as objects
 * (`"cues": { "hot": "#28e214" }`, `"ui": { "accent": "#ff8800" }`), each `#rrggbb` (a gradient,
 * `waveform.*`, a list of two or more). What it leaves out is the default's.
 */
export type Theme = {
  /**
   * What hosts name it by: lowercase letters, digits, `-` and `_`, starting with a letter, 64
   * characters at most, and no other theme's.
   */
  name: string;
  /** What hosts show it as. */
  title: string;
  /** Its colours by token name, nested a level for each dot (`cues.hot`): one at least. */
  tokens: { [key: string]: unknown };
};

/** A setting the host stores and shows in its settings. */
export type Setting = {
  /**
   * Its name, as hooks are given it in `context.settings`: lowercase letters, digits, `-` and
   * `_`, starting with a letter, each key once.
   */
  key: string;
  /** What the user sees it called. Not empty. */
  title: string;
  /** What kind of value it holds. */
  type: SettingType;
  /** Its value until the user sets one, of its type. A secret has none. */
  default?: unknown;
  /** What an `enum` setting can be. */
  choices?: string[];
};

/** What kind of value a setting holds. */
export type SettingType =
  /** Text. */
  | "string"
  /** A number. */
  | "number"
  /** `true` or `false`. */
  | "boolean"
  /** One of `choices`. */
  | "enum"
  /** A file on the computer, by its path. */
  | "file"
  /**
   * A folder. It has no default: which folder a plugin may send files from (see `body_blob`) is
   * the user's to choose.
   */
  | "directory"
  /**
   * A password or a key: kept in the system's keychain, never shown, and given to the plugin
   * only as the host fills it into its `net/fetch` requests. It has no default.
   */
  | "secret";

/**
 * `net`: at most `per_second` `net/fetch` requests a second to `host`, one of the plugin's `net:`
 * capabilities as it's written (`musicbrainz.org`, `*.archive.org`), however many hooks are under
 * way: the limit the server asks its clients to keep.
 */
export type NetLimit = {
  /**
   * One of the plugin's `net:` capabilities as it's written, without `net:` (`musicbrainz.org`,
   * `*.archive.org`). Each host is limited once.
   */
  host: string;
  /**
   * How many `net/fetch` requests a second the host sends there at most: at least 1/3600 (one
   * an hour).
   */
  per_second: number;
  /** Why this limit: whose rule it is. */
  reason: string;
};

/** A plugin's settings now: each one set, else its default. */
export type Settings = {
  plugin: string;
  /** Each one set, else its default; never a secret. */
  settings: { [key: string]: unknown };
  /**
   * Whether each secret setting is set, never what it is; `null` for each when the keychain
   * can't say (see `secrets_unknown`).
   */
  secrets: { [key: string]: boolean | null };
  /** Why the keychain can't say, when it can't: the rest is answered all the same. */
  secrets_unknown?: string | null;
};

/** What a command answers. */
export type CommandOutput =
  /** A headless command's: shown as it is (`--json`), or not at all. */
  | unknown
  | View;

/**
 * What a view command or a panel answers, by `kind`: what to show, or a question for the user
 * first.
 */
export type View =
  /** Lines, each with an optional second line. */
  | {
    kind: "list";
    /** Its heading, if it has one. */
    title?: string | null;
    /** The lines, in order. */
    items: ListItem[];
  }
  /**
   * Rows of cells (strings, numbers, booleans or `null`) under column headings: each a name,
   * or (feature `views`) a name with what its cells are ([`Column`]).
   */
  | {
    kind: "table";
    /** Its heading, if it has one. */
    title?: string | null;
    /** The columns, in order. */
    columns: Column[];
    /** The rows, each a cell a column, in the columns' order. */
    rows: unknown[][];
  }
  /** Labelled values, in order. */
  | {
    kind: "kv";
    /** Its heading, if it has one. */
    title?: string | null;
    /** The labelled values. */
    pairs: Pair[];
  }
  /** Plain text. */
  | {
    kind: "text";
    /** Its heading, if it has one. */
    title?: string | null;
    /** The text, shown as it is. */
    text: string;
  }
  /**
   * A question for the user (feature `choose`): the host asks it, then runs the command again
   * with what was chosen (see [`Choice`]). It's never drawn.
   */
  | (PluginChoice & {
    kind: "choose";
  })
  /** Items with items below them (feature `views`). */
  | {
    kind: "tree";
    /** Its heading, if it has one. */
    title?: string | null;
    /** The items at the top, each with the items below it. */
    items: TreeItem[];
  }
  /** Points, each series a line or bars (feature `views`). */
  | {
    kind: "chart";
    /** Its heading, if it has one. */
    title?: string | null;
    /** Whether its series are lines or bars. */
    style: ChartStyle;
    /** Its series, each named. */
    series: Series[];
    /** What the x axis measures. */
    x_label?: string | null;
    /** What the y axis measures. */
    y_label?: string | null;
  }
  /**
   * A picture (features `views` and `blobs`): a file in the request's scratch folder, which
   * the host reads (see [`crate::Blob`]).
   */
  | {
    kind: "image";
    /** Its heading, if it has one. */
    title?: string | null;
    /** Its file's name in the scratch folder. */
    blob: string;
    /** What it shows, in a few words: what a host that can't draw it says instead. */
    alt: string;
    /**
     * The picture as a `data:` URL, filled in by the host once it has read the blob and
     * found an image there (locallibrary's: a PNG, shrunk to a preview): whatever a plugin
     * sends here is replaced.
     */
    data?: string | null;
  }
  /** Views one after another, each under a title of its own (feature `views`). */
  | {
    kind: "sections";
    /** Its heading, if it has one. */
    title?: string | null;
    /** The sections, in order. None of them is a question. */
    items: Section[];
  };

/** A line of a list. */
export type ListItem = {
  /** The line itself. */
  label: string;
  /** More about it, shown beside it. */
  detail?: string | null;
};

/**
 * A table's column: its heading alone (text), or (feature `views`) a heading and what its cells
 * are.
 */
export type Column =
  /** Its heading alone: its cells are text. */
  | string
  /** Its heading and what its cells are (feature `views`). */
  | TypedColumn;

/** A column and what its cells are. */
export type TypedColumn = {
  /** Its heading. */
  name: string;
  /** What its cells are: `text` unless it says. */
  kind: ColumnKind;
  /** What a `number` column's numbers are in (`BPM`), said after each. */
  unit?: string | null;
};

/** What a column's cells are, for a host to show them as it shows its own. */
export type ColumnKind =
  /** As they are. */
  | "text"
  /** A track, by id: shown by its artist and title where the host has the drive's export. */
  | "track"
  /** Seconds: shown as minutes and seconds (`3:07`). */
  | "duration"
  /** A key (`8A`, `Am`): shown in Camelot notation where it's one. */
  | "key"
  /** Numbers, with the column's unit after each. */
  | "number";

/** A labelled value. */
export type Pair = {
  /** What the value is. */
  label: string;
  /** The value, shown beside its label. */
  value: unknown;
};

/** One of a question's items. */
export type ChoiceItem = {
  /** What the user sees for it, in a line. */
  label: string;
  /** More about it, shown beside the label. */
  detail?: string | null;
  /** What the param is set to when it's chosen (with `multi`, what its list has). */
  value: unknown;
};

/** A question for the user, with the items to choose from. */
export type PluginChoice = {
  /** What's asked, in a line. */
  title: string;
  /** The param the value chosen goes in: one of the hook's. */
  param: string;
  /** Any of the items may be chosen, none too: the param is set to a list of their values. */
  multi?: boolean;
  /** What may be chosen, in the order shown. */
  items: ChoiceItem[];
  /**
   * Questions asked after this one before the hook runs again, each about a param of its own
   * (and asking none of its own). A host that doesn't know them asks this one alone, so a hook
   * still asks what's left when it's run again.
   */
  more?: PluginChoice[];
};

/** An item of a tree, with the items below it. */
export type TreeItem = {
  /** The item itself. */
  label: string;
  /** More about it, shown beside it. */
  detail?: string | null;
  /** The items below it, in order. */
  children?: TreeItem[];
};

/** How a chart draws its series. */
export type ChartStyle =
  /** Each series as a line through its points. */
  | "line"
  /** Each series as bars, one for each point. */
  | "bar";

/** A chart's series: its name and its points, `[x, y]`. */
export type Series = {
  /** What it is, as the chart's legend names it. */
  name: string;
  /** Its points, `[x, y]`, in order. */
  points: [number, number][];
};

/** A part of a `sections` view: a view under a title of its own. */
export type Section = {
  /** Its title, shown above its view. */
  title: string;
  /** What it shows: any view but a question. */
  view: View;
};

/**
 * What planning a plugin's command comes to: its plan, or a question for the user first, after
 * which it's planned again with each of its params set ([`Choice::answered`]).
 */
export type CommandPlanned = {
  choose: PluginChoice;
} | (PluginCommand & PlanFields);

/** A plugin's command, planned: what it said it would do, to run once confirmed. */
export type PluginCommand = {
  plugin: string;
  command: string;
  /** The files it would write, as the plugin says, each with whether it's there already. */
  files: ExportFile[];
};

/**
 * A file an export (or a planned command) writes, as the plugin says, and whether it's there
 * already (and so overwritten).
 */
export type ExportFile = {
  /** Absolute, below the export's `output`. */
  path: string;
  /** What it holds, in a few words (`Traktor collection`). */
  what?: string;
  /** Its size, as far as it's known before it's written. */
  bytes: number;
  exists: boolean;
};

/** A set a plugin will publish, as its dry run said. */
export type SetPublish = {
  plugin: string;
  destination: string;
  /** The set, by id. */
  set: string;
  /** Its recording, on this computer, which goes too. */
  recording: string;
  tracks: number;
  /** Where it would be, when the dry run said. */
  url?: string | null;
  /** The link this destination published the set at before, which publishing replaces. */
  replaces?: string | null;
};

/** What publishing a set did. */
export type SetPublished = {
  set: string;
  /** Where it can be heard, which is the set's link now; none when the plugin didn't say. */
  url?: string | null;
  /** What the link is (`plyr.fm`), when the plugin named it. */
  name?: string | null;
  /** The Atmosphere record holding the recording, when the plugin keeps it as one. */
  record?: StrongRef | null;
  warnings?: string[];
};

/**
 * What planning a plugin's operation comes to: its plan, or a question for the user first, after
 * which it's planned again with each of its params set ([`Choice::answered`]).
 */
export type OpPlanned = {
  choose: PluginChoice;
} | (EditPlan & PlanFields);

/** An export a plugin will write. */
export type PluginExport = {
  plugin: string;
  exporter: string;
  /** The file, or folder, written to. */
  output: string;
  /** The files the export writes. */
  files: ExportFile[];
  /** What goes in, in the plugin's words (`{"tracks": 12, "cues": 40}`). */
  counts: { [key: string]: number };
  /**
   * What the format can't hold, and what to do with the files. (Problems with this library
   * are the plan's warnings.)
   */
  notes: string[];
};

/** What `export/write` answers. */
export type Exported = {
  /** The files written (or, for a dry run, that would be). */
  files: PluginExportedFile[];
  /**
   * What went in, as labelled numbers in the order to show them (`{"tracks": 12, "cues":
   * 40}`): the labels are the plugin's own words.
   */
  counts?: { [key: string]: number };
  /** What the format can't hold, and what to do with the files: the same for any library. */
  notes?: string[];
  /** Problems with this library: missing audio, cues the format has no room for... */
  warnings: string[];
};

/** A file an export writes. */
export type PluginExportedFile = {
  /** Absolute, below the export's `output`. */
  path: string;
  /** What it holds, in a few words (`Traktor collection`). */
  what?: string;
  /** Its size, as far as it's known before it's written. */
  bytes: number;
};

/** An import a plugin read, as the host plans it. */
export type PluginImport = {
  plugin: string;
  importer: string;
  /** The file it read. */
  file: string;
  /**
   * How many of the tracks it read were found on the drive: one track (`found`), several it
   * could be (`ambiguous`) or none (`missing`); only those found are edited.
   */
  tracks: ImportSummary;
  /** The same, of its sessions' plays: those not found are kept as the log names them. */
  plays: ImportSummary;
  /** What's added to the tracks found, planned on the drive. */
  edits: EditPlan;
  /** The sessions it keeps in the vault, as `sessions.list` will list them. */
  sessions: ImportedSession[];
};

/** How many of a tracklist's entries were found, need a decision, or are missing. */
export type ImportSummary = {
  /** How many entries the list has. */
  entries: number;
  /** How many matched one track. */
  found: number;
  /** How many need a decision between candidates. */
  ambiguous: number;
  /** How many matched nothing. */
  missing: number;
};

/** What an import did. */
export type PluginImported = {
  /** The edits' report, when there were any. */
  edits: EditReport | null;
  /** The sessions kept, by id. */
  sessions: string[];
};

/** What analysing a drive's tracks (or the collection's) did. */
export type Analyzed = {
  /** Tracks the analyzer worked out fields for, now kept. */
  analyzed: number;
  /** Tracks with fields kept already, for their audio file as it is. */
  kept: number;
  /**
   * Tracks left out, each with a warning: their audio file isn't on the drive (or this
   * computer), or the plugin failed on them.
   */
  failed: number;
};

/**
 * The plugins' checks, whether each runs, and how long one has to answer, as `plugin checks` and
 * the sidecar's `plugins.checks` show them.
 */
export type Checks = {
  /** In the order the plugins are. */
  checks: ListedCheck[];
  /**
   * How long a check has to answer, in seconds, before it's stopped (a warning says so): the
   * `checks.timeout` setting.
   */
  timeout: number;
};

/**
 * Whether a plugin's check runs, and whether a guard keeps a plan it finds something about from
 * being applied.
 */
export type ListedCheck = {
  plugin: string;
  name: string;
  title: string;
  /**
   * With the check before a set and doctor (`check`), before a plan is applied (`apply`: a
   * guard), or both.
   */
  when: When[];
  on: boolean;
  /** Only a guard's can be on. */
  blocking: boolean;
};

/** What the providers found. */
export type Provided = {
  kind: ProviderKind;
  /** How many tracks they were asked about. */
  asked: number;
  /**
   * Each track something was found for (tags only when they'd change it), in the library's
   * order.
   */
  offers: Offer[];
  /** The images the candidates are of, each once, by id (its content's hash): in base64. */
  images: { [key: string]: string };
  /**
   * A provider that failed (what the others found is offered), one that answered more than is
   * kept (the rest left out), and what each said it found nothing for.
   */
  warnings: string[];
};

/** What was found for a track. */
export type Offer = {
  track: number;
  /** The track, as it's named (`Artist - Title`). */
  name: string;
  /** Best first. */
  candidates: Found[];
  /**
   * The one picked for the user, by its place in `candidates`: the only one scoring the
   * `providers.auto_pick` setting or more.
   */
  picked: number | null;
};

/**
 * The providers the plugins have, and when one's candidate is picked for the user, as `plugin
 * providers` and the sidecar's `plugins.providers` show them.
 */
export type Providers = {
  /** In the order the plugins are. */
  providers: ListedProvider[];
  /**
   * A candidate alone scoring this or more (0 to 1) is picked for the user: the
   * `providers.auto_pick` setting. None (the default): every candidate waits to be picked.
   */
  auto_pick: number | null;
};

export type ListedProvider = {
  plugin: string;
  name: string;
  title: string;
  kind: ProviderKind;
};

/** A role or a part of the analysis, and the analyzers answering it. */
export type RoleChoice = {
  role: RoleOrPart;
  /**
   * The analyzer it's read from now, `<plugin>.<analyzer>` (none: no analyzer has it, or it's
   * turned off).
   */
  chosen: string | null;
  /** Chosen in the settings, rather than by default. */
  set: boolean;
  /** Read from no analyzer, as the settings say ([`turn_off`]). */
  off: boolean;
  /** Every analyzer with it, `<plugin>.<analyzer>`, in the order the app has its plugins. */
  offered: string[];
};

/** A `progress` notification's parameters. */
export type ProgressParams = {
  /** The request it's about. */
  id: RequestId | null;
  event: ProgressEvent;
};

/**
 * What happened, which drive and step it's about, and (for a coalesced `item`) how many files
 * it stands for.
 */
export type ProgressEvent = {
  /** The drive the event is about, when several are written at once. Absent otherwise. */
  target?: string | null;
  /** The step that's running, in an operation made of steps. Absent otherwise. */
  step?: Step | null;
  /** How many files an `item` stands for, when more than one (count `items ?? 1`). */
  items?: number | null;
} & (
  /** An event (`phase_start`, `item`, `bytes`...). */
  | Event
  /** A step begins (`step` says which). */
  | StepStarted);

/** A progress event from a long-running operation. In JSON, `event` names the kind. */
export type Event =
  /** A phase begins. `items`/`bytes` are totals when known up front (0 otherwise). */
  | {
    event: "phase_start";
    /** The phase that begins. */
    phase: Phase;
    /** How many items the phase will go through, or 0 when that isn't known. */
    items: number;
    /** How many bytes the phase will process, or 0 when that isn't known. */
    bytes: number;
  }
  /** Work on one item (usually a file) begins. */
  | {
    event: "item";
    /** The phase the item belongs to. */
    phase: Phase;
    /** The item's path, or a name for it when it isn't a file. */
    path: string;
    /** The item's size in bytes, or 0 when that isn't known or doesn't apply. */
    bytes: number;
  }
  /** `bytes` more bytes were processed in the current phase. */
  | {
    event: "bytes";
    /** The phase the bytes belong to. */
    phase: Phase;
    /** How many bytes were processed since the last `bytes` event. */
    bytes: number;
  }
  /** A phase is done. */
  | {
    event: "phase_end";
    /** The phase that ended. */
    phase: Phase;
  }
  /** Something went wrong that the operation carries on past. */
  | {
    event: "warning";
    /** What went wrong, for a person to read. */
    message: string;
  };

/** The kind of work an [`Event`] belongs to, which a front end names in its progress display. */
export type Phase =
  /** Going through items to see what there is or what needs doing (files, tracks, snapshots). */
  | "scan"
  /** Reading files to hash their contents. */
  | "hash"
  /** Copying or transcoding files to their destination. */
  | "copy"
  /** Writing databases, tags, artwork or other files. */
  | "write"
  /** Deleting files. */
  | "delete"
  /** Reading files back to check they're intact. */
  | "verify"
  /** Formatting a drive. */
  | "format"
  /** Decoding and fingerprinting library tracks. */
  | "fingerprint"
  /** Building the fingerprint index. */
  | "index"
  /** Decoding and fingerprinting a mix. */
  | "listen"
  /** Looking for library tracks in a mix. */
  | "match"
  /** Decoding library tracks to estimate their tempo, key and loudness. */
  | "analyze"
  /** Sending files to a server (a set's recording, by a plugin's `net/fetch`). */
  | "upload"
  /** Timing writes to a drive, of scratch data that's removed after. */
  | "measure";

/** `{"event": "step"}`. */
export type StepStarted = {
  /** Always `step`. */
  event: StepTag;
};

/** A step's start's `event`: always `step`. */
export type StepTag = "step";

/** Step `index` of `total`, counting from 1. `id` names it (`format`, `export`, `verify`, ...). */
export type Step = {
  /** The step's position, from 1. */
  index: number;
  /** How many steps the operation has. */
  total: number;
  /** The step's name. */
  id: string;
};

/**
 * An `event` notification's parameters: drives and the vault (after `events.subscribe`),
 * requests starting and finishing, what `watch.start` does, and what plugins tell the user.
 */
export type Notice = WatchEvent | JobEvent | WatchAction | PluginEvent;

/** What a poll noticed. */
export type WatchEvent =
  /** A volume was mounted (or a different one mounted where another was). */
  | (MountedDrive & {
    event: "drive.attached";
  })
  /** A volume went away; the drive as it was last seen. */
  | (MountedDrive & {
    event: "drive.detached";
  })
  /** A mounted drive's databases or state changed. */
  | {
    event: "drive.changed";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    changed: DriveChange[];
  }
  /**
   * The vault's exports, snapshots, labels, drive registry, settings, smart playlists or
   * sets changed.
   */
  | {
    event: "vault.changed";
    root: string;
    changed: string[];
  }
  /**
   * rekordbox's library on this computer changed: its `master.db` (or the log rekordbox
   * writes beside it) was written.
   */
  | {
    event: "collection.changed";
  }
  /** rekordbox started on this computer. */
  | {
    event: "rekordbox.started";
  }
  /** rekordbox quit on this computer. */
  | {
    event: "rekordbox.quit";
  };

/** What changed on a drive (see [`WatchEvent::Changed`]). */
export type DriveChange =
  /** Its database files: an export, an edit, a sync, or a player recording history. */
  | "databases"
  /** Its `.locallibrary` state: its identity, name, library or lineage. */
  | "state";

/** A request starting or finishing. */
export type JobEvent = {
  event: "job.started";
  id: RequestId | null;
  method: string;
  started: Timestamp;
} | {
  event: "job.finished";
  id: RequestId | null;
  method: string;
  ok: boolean;
  /** The error's `kind`, when it failed. */
  kind?: string | null;
};

/** What watching did about a drive. */
export type WatchAction =
  /** The vault holds the drive's state already. */
  | {
    event: "watch.up_to_date";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    export: string;
  }
  /** The drive holds a state the vault lacks, and it wasn't pulled (watching without `pull`). */
  | {
    event: "watch.pending";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    export: string;
    /** History lists the vault lacks. */
    history_lists: string[];
    /** It would be saved beside the export's newest snapshot (back from a set). */
    beside: boolean;
  }
  /** The drive's state was pulled into the vault as a new snapshot. */
  | {
    event: "watch.pulled";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    export: string;
    snapshot: SnapshotInfo;
    /** History lists the vault lacked. */
    history_lists: string[];
    /** Saved beside the export's newest snapshot, which stays the newest. */
    beside: boolean;
  }
  /** The export's other mounted drives were synced from this one. */
  | {
    event: "watch.synced";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    export: string;
    targets: TargetResult[];
  }
  /**
   * Another operation holds the vault or the drive: it's looked at again once that's done.
   * Said once per wait.
   */
  | {
    event: "watch.waiting";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    reason: string;
  }
  /** Left alone, and why. */
  | {
    event: "watch.skipped";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    reason: string;
  }
  /** Looking at the drive failed (other than waiting on a lock): `kind` is the error's code. */
  | {
    event: "watch.failed";
    root: string;
    /** The identity locallibrary gave it (`.locallibrary/state.json`), if any. */
    id: string | null;
    /** Its adopted name, else the volume's name. */
    name: string;
    /** Whether it holds a rekordbox export (either database). */
    has_export: boolean;
    kind: string;
    message: string;
  };

/** What a plugin did. */
export type PluginEvent = PluginNotice & {
  event: "plugin.notice";
};

/** What a plugin suggests (`host/notify`): an operation's or an action's name, and its params. */
export type Suggested = {
  /** The operation's name, or the action's (`art.fetch`). */
  name: string;
  /** Its params, when it takes any: an object, 64 KiB at most as JSON. */
  params: unknown;
};

/**
 * A line a plugin tells the user (`host/notify`), and what it suggests, with its params: one of
 * its operations (`operation`) or one of the host's actions (`action`) on its own contributions.
 * The front end offers to start it, and the user confirms it as when they start it themselves.
 */
export type PluginNotice = {
  /** The plugin's id. */
  plugin: string;
  message: string;
  operation?: Suggested;
  action?: HostAction;
};

/** A `serve` notification's parameters: what `vault.serve` is doing. */
export type ServeParams = {
  /** The `vault.serve` request it's about. */
  id: RequestId | null;
  event: ServeEvent;
};

/** What serving is doing, as it happens. */
export type ServeEvent =
  /** Serving: give `code` to the other computer. */
  | {
    event: "ready";
    code: string;
  }
  /** A computer with the code connected (`peer`: its key, shortened). */
  | {
    event: "connected";
    peer: string;
  }
  /** A computer without the right code was turned away. */
  | {
    event: "refused";
    peer: string;
  }
  /** A computer that fetched disconnected, having been sent this much. */
  | {
    event: "done";
    peer: string;
    snapshots: number;
    files: number;
    bytes: number;
  };

/** An error response's `error.data`: what a front end can act on without reading the message. */
export type ErrorData = {
  /** Stable: `not_found`, `conflict`, `stale_plan`, `invalid_params`... (see [`crate::Error::code`]). */
  kind: string;
  /** Which decision a `conflict` needs, or what else would resolve the error. */
  reason: Reason | null;
  /**
   * The values it's about: a `path` (for `invalid_params`, where in the request), the space
   * `needed` and `available`, the `drive`, `left` and `right`...
   */
  fields: { [key: string]: unknown };
  /**
   * What a front end can offer: call `method` with `params` (the request that failed, with
   * some parameters added, is one), with administrator rights when `elevate` is set.
   */
  actions: Action[];
};

/**
 * Why an error needs a decision, or what would resolve it: a stable code a front end can switch
 * on (`data.reason` over RPC), next to the error's [`Error::code`].
 */
export type Reason =
  /** Which of two drives is newer can't be told with confidence: choose a direction. */
  | "uncertain"
  /**
   * Both drives changed since they were last in sync: merge them, or choose a direction (the
   * other side's changes are lost).
   */
  | "diverged"
  /** The drives hold different exports: merge them, or choose a direction to overwrite one. */
  | "unrelated"
  /**
   * A drive came back from a set with changes players made: sync it as a pair first, which
   * keeps them in the vault.
   */
  | "back_from_set"
  /**
   * What would be overwritten (an export state, history lists) isn't saved in the vault:
   * pull the drive first, or force it.
   */
  | "not_saved"
  /**
   * The drive holds an older state of the library than the vault: one its latest went
   * through, or an earlier snapshot's (`fields.snapshot`, when a snapshot holds it). Push to
   * update it, or force the pull to record it as the newest.
   */
  | "older_than_vault"
  /**
   * The drive's export has diverged from the vault's: force the pull, pull into another
   * library, or merge.
   */
  | "diverged_from_vault"
  /** The drive is retired (`fields.drive`): bring it back, or force the write. */
  | "retired"
  /** The drive is an archive drive, kept as it is: force the write. */
  | "archive"
  /**
   * Something by that name, or at that path, is there already (`fields.name` or
   * `fields.path`).
   */
  | "exists"
  /** Files of the drive's own are where the library would go (`fields.paths`): move them. */
  | "in_the_way"
  /** An undo copy lists audio that's no longer on the drive (`fields.missing`): force it. */
  | "missing_audio"
  /**
   * The drive changed since the change an undo copy takes back (`fields.changed`), or the undo copy
   * doesn't record what its change left, so that can't be told (`fields.changed` empty):
   * putting it back would take that back too. Force it.
   */
  | "changed_since"
  /**
   * Undo copies made since the one to go back to are gone, so what their changes touched can't be
   * put back as it was: force it to put back what's kept.
   */
  | "undo_copies_gone"
  /** The drive already has its own identity: re-identify it to replace it. */
  | "has_identity"
  /** Another mounted drive holds that identity. */
  | "identity_in_use"
  /** An interrupted operation must be finished first. */
  | "interrupted"
  /** The copy holds a different vault. */
  | "different_vault"
  /**
   * The copy has snapshots this vault doesn't, or changed since it was last copied to: force
   * it to replace them.
   */
  | "copy_ahead"
  /** The label is on another snapshot: take it off first. */
  | "label_taken"
  /** The snapshot is an export's latest or labelled, and stays. */
  | "snapshot_kept"
  /** The update file has problems (`fields.problems`): force it. */
  | "firmware_problems"
  /** The drive is fake: it holds less than it claims. */
  | "fake_capacity"
  /** What it works on changed while it worked: run it again. */
  | "changed"
  /** Replaying recorded edits stopped part way: undo takes back what it made. */
  | "replay_stopped"
  /** Files didn't read back correctly. */
  | "verify_failed"
  /**
   * A plugin's guard the user made blocking (`fields.check`, `<plugin>.<check>`) found
   * something about the plan: deal with what it found, or stop the guard blocking.
   */
  | "blocked"
  /** Several exports could be meant: name one (`fields.exports`). */
  | "choose_export"
  /** Several drives could be meant: name one (`fields.drives`). */
  | "choose_drive"
  /** No export has that name (`fields.export`): start one, or name another. */
  | "unknown_export"
  /** It needs the vault, and there's none (or it isn't given). */
  | "no_vault"
  /** A parameter it needs is missing (`fields.param`). */
  | "missing_param"
  /** The drive has no OneLibrary database (`exportLibrary.db`): convert to add one. */
  | "no_one_library"
  /** The drive has no rekordbox export. */
  | "no_export"
  /**
   * rekordbox's collection can't be decrypted with the key it has (`fields.env` names the
   * variable that gives another).
   */
  | "wrong_key"
  /** No setting has that key. */
  | "unknown_setting"
  /** The settings profile is empty: import or set some first. */
  | "empty_profile"
  /** A feature flag (`fields.flag`) has it turned off for now: nothing to do but wait. */
  | "unavailable"
  /** It needs administrator rights: run it again elevated. */
  | "needs_admin"
  /**
   * Not signed in to an Atmosphere account, or the account a plugin's access is to is signed
   * out or won't stay signed in long enough: sign in.
   */
  | "not_signed_in"
  /** The session ended or was revoked: sign in again. */
  | "session_ended"
  /**
   * The session may not publish, or a plugin's access doesn't reach what it asked: sign in
   * again allowing it.
   */
  | "missing_scope"
  /**
   * A plugin has no access to an account of the type it asked for (`fields.type`): sign in to
   * one for it, or make one its default.
   */
  | "no_access"
  /** The system keychain isn't available: keep the session in a file instead. */
  | "no_keychain";

export type FileProblemOutput = {
  path: string;
  class: FileClass;
  size: number;
  expected?: Hash | null;
  actual?: Hash | null;
  reference?: ReferenceKind | null;
  /**
   * The modification time the good copy had (restored on repair, so syncs and caches see the
   * file they knew).
   */
  mtime?: UnixSeconds | null;
  /** Why it couldn't be read. */
  error?: string | null;
  /** `None`: no known-good copy is available. */
  repair: RepairSource | null;
};

/** Every method, by name: its parameters and result. */
export interface Methods {
  /** control method */
  initialize: { params: NoParams; result: Initialized };
  /** read method */
  version: { params: NoParams; result: VersionInfo };
  /** control method */
  "rpc.describe": { params: DescribeRequest; result: unknown };
  /** control method */
  "$/cancel": { params: CancelRequest; result: Cancelled };
  /** control method */
  "jobs.list": { params: NoParams; result: JobInfo[] };
  /** control method */
  "events.subscribe": { params: Subscribe; result: Subscribed };
  /** control method */
  "events.unsubscribe": { params: NoParams; result: Unsubscribed };
  /** control method */
  "watch.start": { params: StartWatch; result: WatchStarted };
  /** control method */
  "watch.stop": { params: StopWatch; result: WatchStopped };
  /** control method */
  shutdown: { params: Shutdown; result: null };
  /** read method; long running: sends `progress`, can be cancelled */
  status: { params: NoParams; result: DriveStatus[] };
  /** read method */
  "drives.list": { params: ListDrives; result: ListedDrive[] };
  /** read method */
  "drives.mounted": { params: NoParams; result: MountedDrive[] };
  /** read method */
  "drive.info": { params: DriveRef; result: DeviceInfo };
  /** plan method; paired with `drive.adopt.apply` */
  "drive.adopt.plan": { params: AdoptDrive; result: AdoptPlan & PlanFields };
  /** apply method; paired with `drive.adopt.plan` */
  "drive.adopt.apply": { params: ApplyPlan | AdoptDrive; result: DeviceInfo };
  /** read method */
  "drive.contents": { params: DriveContentsRequest; result: LibraryPage };
  /** read method */
  "playlists.tree": { params: LibraryRef; result: PlaylistTree };
  /** read method */
  "tracks.get": { params: TracksGet; result: TracksById };
  /** read method */
  "tracks.query": { params: TracksQuery; result: TracksPage };
  /** read method */
  "track.analysis": { params: AnalysisRequest; result: AnalysisView };
  /** read method */
  "tracks.analysis": { params: TracksAnalysisRequest; result: TracksAnalysis };
  /** read method */
  "track.fields": { params: PluginFieldsRequest; result: PluginFields };
  /** read method */
  "track.show": { params: TrackDetailsRequest; result: TrackDetails[] };
  /** read method */
  "track.matches": { params: MatchesRequest; result: HarmonicMatch[] };
  /** read method */
  "undo.list": { params: UndoListRequest; result: UndoList };
  /** plan method; paired with `undo.apply`; can delete or overwrite something */
  "undo.plan": { params: UndoRequest; result: UndoPlan & PlanFields };
  /** apply method; paired with `undo.plan`; can delete or overwrite something */
  "undo.apply": { params: ApplyPlan | UndoRequest; result: UndoCopyInfo };
  /** read method; long running: sends `progress`, can be cancelled */
  compare: { params: ComparePair; result: Comparison };
  /** plan method; paired with `sync.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "sync.plan": { params: SyncRequest; result: SyncPreview & PlanFields };
  /** apply method; paired with `sync.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "sync.apply": { params: ApplyPlan | SyncRequest; result: SyncResult };
  /** plan method; paired with `sync.many.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "sync.many.plan": { params: SyncManyRequest; result: SyncManyPreview & PlanFields };
  /** apply method; paired with `sync.many.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "sync.many.apply": { params: ApplyPlan | SyncManyRequest; result: TargetResult[] };
  /** plan method; paired with `sync.group.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "sync.group.plan": { params: SyncSetRequest; result: SyncManyPreview & PlanFields };
  /** apply method; paired with `sync.group.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "sync.group.apply": { params: ApplyPlan | SyncSetRequest; result: TargetResult[] };
  /** plan method; paired with `pull.apply`; long running: sends `progress`, can be cancelled */
  "pull.plan": { params: PullRequest; result: PullPlan & PlanFields };
  /** apply method; paired with `pull.plan`; long running: sends `progress`, can be cancelled */
  "pull.apply": { params: ApplyPlan | PullRequest; result: PullReport };
  /** plan method; paired with `push.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "push.plan": { params: PushRequest; result: PushPreview & PlanFields };
  /** apply method; paired with `push.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "push.apply": { params: ApplyPlan | PushRequest; result: SyncReport };
  /** plan method; paired with `merge.apply`; long running: sends `progress`, can be cancelled */
  "merge.plan": { params: MergeRequest; result: MergePlan & PlanFields };
  /** apply method; paired with `merge.plan`; long running: sends `progress`, can be cancelled */
  "merge.apply": { params: ApplyPlan | MergeRequest; result: MergeReport };
  /** plan method; paired with `convert.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "convert.plan": { params: ConvertRequest; result: ConvertPlan & PlanFields };
  /** apply method; paired with `convert.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "convert.apply": { params: ApplyPlan | ConvertRequest; result: ConvertReport };
  /** read method */
  "vault.info": { params: NoParams; result: VaultInfo };
  /** read method */
  "vault.history": { params: HistoryRequest; result: SnapshotInfo[] };
  /** plan method; paired with `vault.gc.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "vault.gc.plan": { params: WriteOptions; result: GcReport & PlanFields };
  /** apply method; paired with `vault.gc.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "vault.gc.apply": { params: ApplyPlan | GcRequest; result: GcReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "vault.verify": { params: NoParams; result: VerifyReport };
  /** plan method; paired with `vault.prune.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "vault.prune.plan": { params: PruneOptions; result: PruneReport & PlanFields };
  /** apply method; paired with `vault.prune.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "vault.prune.apply": { params: ApplyPlan | PruneOptions; result: PruneReport };
  /** immediate method; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "vault.copy": { params: VaultCopyRequest; result: CopyReport };
  /** read method */
  "vault.copies": { params: NoParams; result: CopyStatus[] };
  /** immediate method */
  "snapshot.label": { params: LabelRequest; result: SnapshotLabel };
  /** read method */
  "snapshot.contents": { params: SnapshotContentsRequest; result: LibraryPage };
  /** read method */
  "export.list": { params: NoParams; result: ExportListing[] };
  /** read method; long running: sends `progress`, can be cancelled */
  "vault.serve": { params: ServeOptions; result: ServeReport };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "vault.fetch": { params: FetchRequest; result: FetchReport };
  /** immediate method */
  "export.rename": { params: RenameExport; result: ExportRecord };
  /** plan method; paired with `edit.apply`; can delete or overwrite something */
  "edit.plan": { params: EditRequest; result: EditPlan & PlanFields };
  /** apply method; paired with `edit.plan`; can delete or overwrite something */
  "edit.apply": { params: ApplyPlan | EditRequest; result: EditReport };
  /** read method */
  "edits.list": { params: DriveRef; result: JournalEntry[] };
  /** plan method; paired with `edits.replay.apply` */
  "edits.replay.plan": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: EditPlan & PlanFields };
  /** apply method; paired with `edits.replay.plan` */
  "edits.replay.apply": { params: ApplyPlan | {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: EditReport };
  /** plan method; paired with `edits.clear.apply`; can delete or overwrite something */
  "edits.clear.plan": { params: ClearEdits; result: ClearEditsPlan & PlanFields };
  /** apply method; paired with `edits.clear.plan`; can delete or overwrite something */
  "edits.clear.apply": { params: ApplyPlan | ClearEdits; result: ClearedEdits };
  /** read method */
  "smart.list": { params: NoParams; result: SmartPlaylists };
  /** immediate method */
  "smart.set": { params: SetSmartPlaylist; result: SmartPlaylists };
  /** immediate method; can delete or overwrite something */
  "smart.remove": { params: RemoveSmartPlaylist; result: SmartPlaylists };
  /** plan method; paired with `smart.write.apply`; can delete or overwrite something */
  "smart.write.plan": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: EditPlan & PlanFields };
  /** apply method; paired with `smart.write.plan`; can delete or overwrite something */
  "smart.write.apply": { params: ApplyPlan | {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: EditReport };
  /** plan method; paired with `dedupe.apply`; can delete or overwrite something */
  "dedupe.plan": { params: DedupeRequest; result: EditPlan & PlanFields };
  /** apply method; paired with `dedupe.plan`; can delete or overwrite something */
  "dedupe.apply": { params: ApplyPlan | DedupeRequest; result: EditReport };
  /** plan method; paired with `relocate.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "relocate.plan": { params: RelocateRequest; result: RelocatePlan & PlanFields };
  /** apply method; paired with `relocate.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "relocate.apply": { params: ApplyPlan | RelocateRequest; result: EditReport };
  /** plan method; paired with `upgrade.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "upgrade.plan": { params: UpgradeRequest; result: UpgradePlan & PlanFields };
  /** apply method; paired with `upgrade.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "upgrade.apply": { params: ApplyPlan | UpgradeRequest; result: EditReport };
  /** plan method; paired with `history.delete.apply`; can delete or overwrite something */
  "history.delete.plan": { params: DeleteHistoryRequest; result: EditPlan & PlanFields };
  /** apply method; paired with `history.delete.plan`; can delete or overwrite something */
  "history.delete.apply": { params: ApplyPlan | DeleteHistoryRequest; result: EditReport };
  /** plan method; paired with `pack.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "pack.plan": { params: PackRequest; result: PackPlan & PlanFields };
  /** apply method; paired with `pack.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "pack.apply": { params: ApplyPlan | PackRequest; result: PackReport };
  /** read method */
  "tags.list": { params: DriveRef; result: MyTags };
  /** plan method; paired with `tags.apply`; can delete or overwrite something */
  "tags.plan": { params: TagsEdit; result: TagPlan & PlanFields };
  /** apply method; paired with `tags.plan`; can delete or overwrite something */
  "tags.apply": { params: ApplyPlan | TagsEdit; result: TagReport };
  /** read method */
  "cues.list": { params: ListCues; result: TrackCues[] };
  /** plan method; paired with `cues.apply`; can delete or overwrite something */
  "cues.plan": { params: EditCues; result: CuePlan & PlanFields };
  /** apply method; paired with `cues.plan`; can delete or overwrite something */
  "cues.apply": { params: ApplyPlan | EditCues; result: CueReport };
  /** plan method; paired with `playlist.restore.apply`; can delete or overwrite something */
  "playlist.restore.plan": { params: PlaylistRestoreRequest; result: PlaylistRestorePreview & PlanFields };
  /** apply method; paired with `playlist.restore.plan`; can delete or overwrite something */
  "playlist.restore.apply": { params: ApplyPlan | PlaylistRestoreRequest; result: EditReport };
  /** read method */
  "settings.schema": { params: NoParams; result: SettingDef[] };
  /** read method */
  "settings.profile": { params: NoParams; result: SettingsProfile };
  /** immediate method */
  "settings.set": { params: SetSettings; result: SettingsProfile };
  /** immediate method */
  "settings.unset": { params: UnsetSettings; result: SettingsProfile };
  /** read method */
  "settings.show": { params: DriveRef; result: DriveSettingsView };
  /** plan method; paired with `settings.write.apply`; can delete or overwrite something */
  "settings.write.plan": { params: SettingsApplyRequest; result: SettingsApplyPlan & PlanFields };
  /** apply method; paired with `settings.write.plan`; can delete or overwrite something */
  "settings.write.apply": { params: ApplyPlan | ApplySettings; result: DriveSettingsResult[] | ApplyReport };
  /** plan method; paired with `settings.import.apply`; can delete or overwrite something */
  "settings.import.plan": { params: ImportSettings; result: ImportSettingsPlan & PlanFields };
  /** apply method; paired with `settings.import.plan`; can delete or overwrite something */
  "settings.import.apply": { params: ApplyPlan | ImportSettings; result: SettingsProfile };
  /** read method */
  "settings.export": { params: NoParams; result: SettingsExport };
  /** plan method; paired with `settings.import_file.apply`; can delete or overwrite something */
  "settings.import_file.plan": { params: ImportSettingsFile; result: ImportSettingsFilePlan & PlanFields };
  /** apply method; paired with `settings.import_file.plan`; can delete or overwrite something */
  "settings.import_file.apply": { params: ApplyPlan | ImportSettingsFile; result: SettingsExport };
  /** read method */
  "art.missing": { params: DriveRef; result: TrackRef[] };
  /** read method */
  "art.get": { params: ArtworkRequest; result: OneOrMany_for_ArtworkImage };
  /** read method */
  "art.path": { params: ArtworkRequest; result: OneOrMany_for_ArtworkFile };
  /** plan method; paired with `art.set.apply`; can delete or overwrite something */
  "art.set.plan": { params: SetArtwork; result: EditPlan & PlanFields };
  /** apply method; paired with `art.set.plan`; can delete or overwrite something */
  "art.set.apply": { params: ApplyPlan | SetArtwork; result: EditReport };
  /** plan method; paired with `art.auto.apply` */
  "art.auto.plan": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: AutoArtworkPlan & PlanFields };
  /** apply method; paired with `art.auto.plan`; long running: sends `progress`, can be cancelled */
  "art.auto.apply": { params: ApplyPlan | {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: ArtworkReport };
  /** plan method; paired with `art.embed.apply`; can delete or overwrite something */
  "art.embed.plan": { params: EmbedArtwork; result: EmbedPlan & PlanFields };
  /** apply method; paired with `art.embed.plan`; can delete or overwrite something */
  "art.embed.apply": { params: ApplyPlan | EmbedArtwork; result: EmbedReport };
  /** plan method; paired with `art.unembed.apply`; can delete or overwrite something */
  "art.unembed.plan": { params: UnembedRequest; result: UnembedPlan & PlanFields };
  /** apply method; paired with `art.unembed.plan`; can delete or overwrite something */
  "art.unembed.apply": { params: ApplyPlan | UnembedRequest; result: UnembedReport };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "library.export": { params: ExportPlaylist; result: ExportReport };
  /** read method */
  diff: { params: DiffRequest; result: PlaylistDiff };
  /** read method; long running: sends `progress`, can be cancelled */
  doctor: { params: DoctorRequest; result: DoctorReport };
  /** plan method; paired with `doctor.orphans.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "doctor.orphans.plan": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: OrphanPlan & PlanFields };
  /** apply method; paired with `doctor.orphans.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "doctor.orphans.apply": { params: ApplyPlan | {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: OrphanCleanReport };
  /** read method; long running: sends `progress`, can be cancelled */
  check: { params: CheckRequest; result: CheckReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "analysis.bench": { params: AnalysisBenchRequest; result: BenchReport };
  /** read method */
  "plays.history": { params: DriveRef; result: DriveHistory };
  /** read method; long running: sends `progress`, can be cancelled */
  "plays.archive": { params: HistoryArchiveRequest; result: HistoryArchive };
  /** read method */
  "plays.stats": { params: PlayStatsRequest; result: PlayStats };
  /** read method */
  "players.models": { params: NoParams; result: Model[] };
  /** read method */
  "players.show": { params: NoParams; result: RememberedPlayers };
  /** plan method; paired with `players.set.apply` */
  "players.set.plan": { params: SetPlayers; result: PlayersPlan & PlanFields };
  /** apply method; paired with `players.set.plan` */
  "players.set.apply": { params: ApplyPlan | SetPlayers; result: RememberedPlayers };
  /** plan method; paired with `players.clear.apply` */
  "players.clear.plan": { params: ClearPlayers; result: PlayersPlan & PlanFields };
  /** apply method; paired with `players.clear.plan` */
  "players.clear.apply": { params: ApplyPlan | ClearPlayers; result: RememberedPlayers };
  /** read method */
  "disks.list": { params: NoParams; result: DiskView[] };
  /** plan method; paired with `format.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "format.plan": { params: FormatRequest; result: FormatPlan & PlanFields };
  /** apply method; paired with `format.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "format.apply": { params: ApplyPlan | FormatApply; result: FormatReport };
  /** read method */
  "account.status": { params: NoParams; result: AccountStatus };
  /** read method; long running: sends `progress`, can be cancelled */
  "account.check": { params: NoParams; result: AccountInfo };
  /** read method; long running: sends `progress`, can be cancelled */
  "account.flags": { params: AccountFlagsRequest; result: FlagReport };
  /** immediate method */
  "account.login.begin": { params: AccountLoginRequest; result: LoginStart };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "account.login.finish": { params: AccountLoginFinish; result: AccountInfo };
  /** immediate method */
  "account.login.paste": { params: AccountLoginPaste; result: AccountInfo };
  /** immediate method */
  "account.login.cancel": { params: AccountLoginCancel; result: Cancelled };
  /** immediate method */
  "account.logout": { params: WriteOptions; result: LogoutReport };
  /** immediate method */
  "account.teal.set": { params: TealPlaysRequest; result: TealPlays };
  /** immediate method */
  "teal.listened": { params: TealListen; result: Written | null };
  /** read method */
  "account.client_metadata": { params: ClientMetadataRequest; result: unknown };
  /** read method; long running: sends `progress`, can be cancelled */
  "profile.build": { params: ProfileRequest; result: ProfileView };
  /** read method; long running: sends `progress`, can be cancelled */
  "profile.document": { params: ProfileRequest; result: ProfileDocument };
  /** read method */
  "profile.prefs": { params: NoParams; result: ProfilePrefs };
  /** immediate method */
  "profile.prefs.set": { params: PrefsUpdate; result: ProfilePrefs };
  /** plan method; paired with `profile.publish.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "profile.publish.plan": { params: {
    /**
     * Drives to read. Default: the mounted rekordbox drives in the vault's registry, so a drive
     * someone else plugged in doesn't count as the DJ's; every mounted rekordbox drive when the
     * registry is empty.
     */
    drives?: string[];
    /** Leave the vault out (its sets, archived history lists and exports). */
    no_vault?: boolean;
    /**
     * Only these vault exports (names or ids). Default: the exports the named drives are
     * linked to, or every export.
     */
    exports?: string[];
    /**
     * Only sets played from this day: `2026`, `2026-09` or `2026-09-30`. Without declared sets,
     * sessions first archived from it.
     */
    since?: string | null;
    /** Only sets played up to this day (same forms). */
    until?: string | null;
    /** Without declared sets: sessions with fewer tracks don't count (default 5). */
    min_set_tracks?: number | null;
    /** Entries in ranked lists (default 10). */
    top?: number | null;
    /** Skip analysis files: no phrase mood or cue statistics, but much faster. */
    no_analysis?: boolean;
    /**
     * Leave out rekordbox's collection on this computer (`master.db`). It's read only when no
     * drive or export is named: then it's the collection the profile describes, as rekordbox
     * shows it now, rather than the copies on drives and in the vault.
     */
    no_collection?: boolean;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: PublishPlan & PlanFields };
  /** apply method; paired with `profile.publish.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "profile.publish.apply": { params: ApplyPlan | {
    /**
     * Drives to read. Default: the mounted rekordbox drives in the vault's registry, so a drive
     * someone else plugged in doesn't count as the DJ's; every mounted rekordbox drive when the
     * registry is empty.
     */
    drives?: string[];
    /** Leave the vault out (its sets, archived history lists and exports). */
    no_vault?: boolean;
    /**
     * Only these vault exports (names or ids). Default: the exports the named drives are
     * linked to, or every export.
     */
    exports?: string[];
    /**
     * Only sets played from this day: `2026`, `2026-09` or `2026-09-30`. Without declared sets,
     * sessions first archived from it.
     */
    since?: string | null;
    /** Only sets played up to this day (same forms). */
    until?: string | null;
    /** Without declared sets: sessions with fewer tracks don't count (default 5). */
    min_set_tracks?: number | null;
    /** Entries in ranked lists (default 10). */
    top?: number | null;
    /** Skip analysis files: no phrase mood or cue statistics, but much faster. */
    no_analysis?: boolean;
    /**
     * Leave out rekordbox's collection on this computer (`master.db`). It's read only when no
     * drive or export is named: then it's the collection the profile describes, as rekordbox
     * shows it now, rather than the copies on drives and in the vault.
     */
    no_collection?: boolean;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: Published };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "sets.lookup": { params: SetPublishRequest; result: SetLookup };
  /** plan method; paired with `playlist.publish.apply`; can delete or overwrite something */
  "playlist.publish.plan": { params: PlaylistPublishRequest; result: PublishPlan & PlanFields };
  /** apply method; paired with `playlist.publish.plan`; can delete or overwrite something */
  "playlist.publish.apply": { params: ApplyPlan | PlaylistPublishRequest; result: Published };
  /** plan method; paired with `playlist.unpublish.apply`; can delete or overwrite something */
  "playlist.unpublish.plan": { params: PlaylistUnpublishRequest; result: UnpublishPlan & PlanFields };
  /** apply method; paired with `playlist.unpublish.plan`; can delete or overwrite something */
  "playlist.unpublish.apply": { params: ApplyPlan | PlaylistUnpublishRequest; result: Unpublished };
  /** plan method; paired with `sets.publish.apply`; can delete or overwrite something */
  "sets.publish.plan": { params: SetPublishRequest; result: PublishPlan & PlanFields };
  /** apply method; paired with `sets.publish.plan`; can delete or overwrite something */
  "sets.publish.apply": { params: ApplyPlan | SetPublishRequest; result: Published };
  /** plan method; paired with `settings.publish.apply`; can delete or overwrite something */
  "settings.publish.plan": { params: WriteOptions; result: PublishPlan & PlanFields };
  /** apply method; paired with `settings.publish.plan`; can delete or overwrite something */
  "settings.publish.apply": { params: ApplyPlan | WriteOptions; result: Published };
  /** plan method; paired with `settings.import_published.apply`; can delete or overwrite something */
  "settings.import_published.plan": { params: ImportPublishedSettings; result: SettingsImportPlan & PlanFields };
  /** apply method; paired with `settings.import_published.plan`; can delete or overwrite something */
  "settings.import_published.apply": { params: ApplyPlan | ImportPublishedSettings; result: SettingsProfile };
  /** read method */
  "sets.list": { params: SetsQuery; result: Set[] };
  /** read method */
  "sets.get": { params: SetRef; result: Set };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "sets.new": { params: NewSet; result: SetChange };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "sets.edit": { params: EditSet; result: SetChange };
  /** immediate method; can delete or overwrite something */
  "sets.delete": { params: {
    /** The set: `last`, an id prefix of 4 or more, a title, or a day. */
    set?: string | null;
    /** Without `set`: the latest set at the venue whose name contains this (ignoring case). */
    venue?: string | null;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: Set };
  /** immediate method */
  "sets.export": { params: SetExport; result: SetExportReport };
  /** read method */
  "sets.played": { params: TrackPlaysQuery; result: Appearance[] };
  /** plan method; paired with `sets.playlist.apply` */
  "sets.playlist.plan": { params: SetPlaylist; result: EditPlan & PlanFields };
  /** apply method; paired with `sets.playlist.plan` */
  "sets.playlist.apply": { params: ApplyPlan | SetPlaylist; result: EditReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "sets.suggest": { params: SuggestSets; result: Suggestions };
  /** read method; long running: sends `progress`, can be cancelled */
  "sessions.list": { params: SessionsRequest; result: Gathered };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "sessions.dismiss": { params: DismissSessions; result: string[] };
  /** immediate method */
  "sessions.import": { params: ImportSessionLog; result: ImportedSession };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "mix.index": { params: IndexMixLibrary; result: IndexReport };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "mix.identify": { params: IdentifyMixRequest; result: IdentifiedMix };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "mix.export": { params: ExportMix; result: MixExport };
  /** read method */
  "mix.reports.list": { params: NoParams; result: SavedReport[] };
  /** read method */
  "mix.reports.get": { params: ReportRef; result: IdentifiedMix };
  /** immediate method */
  "mix.reports.html": { params: ReportHtml; result: ReportPage };
  /** read method; long running: sends `progress`, can be cancelled */
  "fleet.status": { params: FleetRequest; result: FleetStatus };
  /** read method */
  "drives.known": { params: FleetRequest; result: KnownDrive[] };
  /** plan method; paired with `drive.rename.apply` */
  "drive.rename.plan": { params: RenameDrive; result: RenamePlan & PlanFields };
  /** apply method; paired with `drive.rename.plan` */
  "drive.rename.apply": { params: ApplyPlan | RenameDrive; result: RenameReport };
  /** immediate method; can delete or overwrite something */
  "drive.forget": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: DriveRecord };
  /** immediate method */
  "drive.role": { params: SetRole; result: DriveRecord };
  /** immediate method */
  "drive.retire": { params: RetireDrive; result: DriveRecord };
  /** read method */
  "drive.log": { params: DriveRef; result: DriveRecord };
  /** read method */
  "drive.speed": { params: DriveRef; result: DriveSpeedReport };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "drive.speed.measure": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: DriveSpeedReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "drive.recognise": { params: DriveRef; result: Recognition };
  /** plan method; paired with `drive.adopt_as.apply`; can delete or overwrite something */
  "drive.adopt_as.plan": { params: AdoptAs; result: AdoptAsPlan & PlanFields };
  /** apply method; paired with `drive.adopt_as.plan`; can delete or overwrite something */
  "drive.adopt_as.apply": { params: ApplyPlan | AdoptAs; result: DeviceInfo };
  /** plan method; paired with `drive.reidentify.apply`; can delete or overwrite something */
  "drive.reidentify.plan": { params: Reidentify; result: ReidentifyPlan & PlanFields };
  /** apply method; paired with `drive.reidentify.plan`; can delete or overwrite something */
  "drive.reidentify.apply": { params: ApplyPlan | Reidentify; result: DeviceInfo };
  /** read method */
  "drive.groups": { params: NoParams; result: DriveSet[] };
  /** plan method; paired with `drive.eject.apply` */
  "drive.eject.plan": { params: EjectDrives; result: EjectPlan & PlanFields };
  /** apply method; paired with `drive.eject.plan` */
  "drive.eject.apply": { params: ApplyPlan | EjectDrives; result: EjectReport[] };
  /** read method; long running: sends `progress`, can be cancelled */
  "drive.verify": { params: VerifyRequest; result: ScrubReport };
  /** immediate method; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "drive.repair": { params: RepairRequest; result: RepairReport };
  /** immediate method; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "drive.fsck": { params: FsCheckRequest; result: FsCheckReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "drive.space": { params: DriveRef; result: SpaceReport };
  /** plan method; paired with `drive.contact.apply` */
  "drive.contact.plan": { params: SetContact; result: ContactPlan & PlanFields };
  /** apply method; paired with `drive.contact.plan` */
  "drive.contact.apply": { params: ApplyPlan | SetContact; result: ContactReport };
  /** read method */
  "player.show": { params: DriveRef; result: PlayerIdentity };
  /** plan method; paired with `player.set.apply` */
  "player.set.plan": { params: SetPlayerIdentity; result: PlayerPlan & PlanFields };
  /** apply method; paired with `player.set.plan` */
  "player.set.apply": { params: ApplyPlan | SetPlayerIdentity; result: PlayerIdentity };
  /** plan method; paired with `tidy.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "tidy.plan": { params: TidyRequest; result: TidyPlan & PlanFields };
  /** apply method; paired with `tidy.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "tidy.apply": { params: ApplyPlan | TidyRequest; result: TidyReport };
  /** read method */
  "recordings.list": { params: DriveRef; result: Recording[] };
  /** plan method; paired with `recordings.collect.apply` */
  "recordings.collect.plan": { params: CollectRecordings; result: CollectPlan & PlanFields };
  /** apply method; paired with `recordings.collect.plan`; long running: sends `progress`, can be cancelled */
  "recordings.collect.apply": { params: ApplyPlan | CollectRecordings; result: CollectReport };
  /** plan method; paired with `firmware.apply` */
  "firmware.plan": { params: FirmwareRequest; result: FirmwarePlan & PlanFields };
  /** apply method; paired with `firmware.plan`; long running: sends `progress`, can be cancelled */
  "firmware.apply": { params: ApplyPlan | FirmwareRequest; result: FirmwareReport };
  /** plan method; paired with `firmware.remove.apply`; can delete or overwrite something */
  "firmware.remove.plan": { params: {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: FirmwareRemovePlan & PlanFields };
  /** apply method; paired with `firmware.remove.plan`; can delete or overwrite something */
  "firmware.remove.apply": { params: ApplyPlan | {
    drive: string;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: string[] };
  /** plan method; paired with `provision.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "provision.plan": { params: ProvisionRequest; result: ProvisionPlan & PlanFields };
  /** apply method; paired with `provision.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "provision.apply": { params: ApplyPlan | ProvisionApply; result: ProvisionReport };
  /** plan method; paired with `refresh.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "refresh.plan": { params: RefreshRequest; result: JobPlan & PlanFields };
  /** apply method; paired with `refresh.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "refresh.apply": { params: ApplyPlan | RefreshRequest; result: JobReport };
  /** plan method; paired with `prep.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "prep.plan": { params: SetJobRequest; result: JobPlan & PlanFields };
  /** apply method; paired with `prep.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "prep.apply": { params: ApplyPlan | SetJobRequest; result: JobReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "collection.info": { params: CollectionRef; result: CollectionInfo };
  /** read method; long running: sends `progress`, can be cancelled */
  "collection.library": { params: CollectionRef; result: CollectionView };
  /** read method; long running: sends `progress`, can be cancelled */
  "collection.diff": { params: CollectionDiffRequest; result: DriveDiff };
  /** plan method; paired with `collection.export.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "collection.export.plan": { params: CollectionExportRequest; result: CollectionExportPlan & PlanFields };
  /** apply method; paired with `collection.export.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "collection.export.apply": { params: ApplyPlan | CollectionExportRequest; result: CollectionExportReport };
  /** read method */
  "accounts.list": { params: NoParams; result: Accounts };
  /** immediate method */
  "accounts.sign_in.begin": { params: BeginSignIn; result: AccountSignIn };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "accounts.sign_in.finish": { params: FinishSignIn; result: AccountSignedIn };
  /** immediate method */
  "accounts.sign_in.paste": { params: PasteSignIn; result: AccountSignedIn };
  /** immediate method */
  "accounts.sign_in.cancel": { params: CancelSignIn; result: Cancelled };
  /** immediate method */
  "accounts.sign_out": { params: SignOut; result: AccountSignedOut };
  /** read method */
  "accounts.access.list": { params: ListAccesses; result: Access[] };
  /** immediate method */
  "accounts.access.give": { params: GiveAccess; result: Access };
  /** immediate method */
  "accounts.access.set_default": { params: AccessRef; result: Access };
  /** immediate method */
  "accounts.access.take_away": { params: AccessRef; result: Access };
  /** immediate method */
  "accounts.access.restore": { params: RestoreAccess; result: Access[] };
  /** immediate method */
  "accounts.restore_automatically": { params: RestoreAutomatically; result: AutoRestore };
  /** read method */
  "plugins.list": { params: NoParams; result: Listed[] };
  /** read method */
  "plugins.describe": { params: PluginRef; result: Described };
  /** read method */
  "plugins.settings": { params: PluginRef; result: Settings };
  /** immediate method */
  "plugins.settings.set": { params: SetPluginSetting; result: Settings };
  /** plan method; paired with `plugins.apply_analysis.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.apply_analysis.plan": { params: ApplyAnalysis; result: EditPlan & PlanFields };
  /** apply method; paired with `plugins.apply_analysis.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.apply_analysis.apply": { params: ApplyPlan | ApplyAnalysis; result: EditReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "plugins.run": { params: RunPluginCommand; result: CommandOutput };
  /** plan method; paired with `plugins.command.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.command.plan": { params: {
    plugin: string;
    command: string;
    /** As the command's `params` schema says (`plugins.describe`). */
    params?: unknown;
    context?: PluginContext;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: CommandPlanned };
  /** apply method; paired with `plugins.command.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.command.apply": { params: ApplyPlan | {
    plugin: string;
    command: string;
    /** As the command's `params` schema says (`plugins.describe`). */
    params?: unknown;
    context?: PluginContext;
    /** Allow writing to archive and retired drives, which are refused (`conflict`) otherwise. */
    overwrite_archive?: boolean;
  }; result: CommandOutput };
  /** immediate method; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.vault.copy": { params: CopyTo; result: CopyReport };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "plugins.vault.restore": { params: RestoreFrom; result: FetchReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "plugins.vault.verify": { params: VerifyFrom; result: ScrubReport };
  /** immediate method; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.vault.repair": { params: RepairFrom; result: RepairReport };
  /** plan method; paired with `plugins.publish.apply`; long running: sends `progress`, can be cancelled */
  "plugins.publish.plan": { params: PublishSetAt; result: SetPublish & PlanFields };
  /** apply method; paired with `plugins.publish.plan`; long running: sends `progress`, can be cancelled */
  "plugins.publish.apply": { params: ApplyPlan | PublishSetAt; result: SetPublished };
  /** plan method; paired with `plugins.op.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.op.plan": { params: PlanPluginOp; result: OpPlanned };
  /** apply method; paired with `plugins.op.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.op.apply": { params: ApplyPlan | PlanPluginOp; result: EditReport };
  /** read method; long running: sends `progress`, can be cancelled */
  "plugins.panel": { params: RenderPluginPanel; result: View };
  /** plan method; paired with `plugins.export.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.export.plan": { params: PlanPluginExport; result: PluginExport & PlanFields };
  /** apply method; paired with `plugins.export.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.export.apply": { params: ApplyPlan | PlanPluginExport; result: Exported };
  /** plan method; paired with `plugins.import.apply`; long running: sends `progress`, can be cancelled */
  "plugins.import.plan": { params: PlanPluginImport; result: PluginImport & PlanFields };
  /** apply method; paired with `plugins.import.plan`; long running: sends `progress`, can be cancelled */
  "plugins.import.apply": { params: ApplyPlan | PlanPluginImport; result: PluginImported };
  /** immediate method; long running: sends `progress`, can be cancelled */
  "plugins.analyze": { params: AnalyzeWithPlugin; result: Analyzed };
  /** plan method; paired with `plugins.apply_fields.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.apply_fields.plan": { params: ApplyFields; result: EditPlan & PlanFields };
  /** apply method; paired with `plugins.apply_fields.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.apply_fields.apply": { params: ApplyPlan | ApplyFields; result: EditReport };
  /** read method */
  "plugins.checks": { params: NoParams; result: Checks };
  /** immediate method */
  "plugins.checks.set": { params: SetCheck; result: Checks };
  /** immediate method */
  "plugins.checks.timeout.set": { params: SetTimeout; result: Checks };
  /** read method; long running: sends `progress`, can be cancelled */
  "plugins.provide": { params: Provide; result: Provided };
  /** plan method; paired with `plugins.provide.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.provide.plan": { params: PlanProvided; result: EditPlan & PlanFields };
  /** apply method; paired with `plugins.provide.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.provide.apply": { params: ApplyPlan | PlanProvided; result: EditReport };
  /** read method */
  "plugins.providers": { params: NoParams; result: Providers };
  /** immediate method */
  "plugins.providers.set": { params: SetAutoPick; result: Providers };
  /** read method */
  "plugins.roles": { params: NoParams; result: RoleChoice[] };
  /** immediate method */
  "plugins.roles.set": { params: ChooseRole; result: RoleChoice[] };
  /** plan method; paired with `plugins.source.apply`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.source.plan": { params: SourceExport; result: CollectionExportPlan & PlanFields };
  /** apply method; paired with `plugins.source.plan`; long running: sends `progress`, can be cancelled; can delete or overwrite something */
  "plugins.source.apply": { params: ApplyPlan | SourceExport; result: CollectionExportReport };
}

export type MethodName = keyof Methods;
export type Params<M extends MethodName> = Methods[M]["params"];
export type Result<M extends MethodName> = Methods[M]["result"];

/** Notifications the sidecar sends, by method. */
export interface Notifications {
  progress: ProgressParams;
  event: Notice;
  serve: ServeParams;
}
