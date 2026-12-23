use super::*;

#[test]
fn genres_are_split_and_spelled_one_way() {
    let none = IndexMap::new();
    assert_eq!(genres("deep house / Tech-House", &none), ["Deep House", "Tech House"]);
    assert_eq!(genres("DnB", &none), ["Drum & Bass"]);
    assert_eq!(genres("Drum & Bass", &none), ["Drum & Bass"]);
    assert_eq!(genres("UK garage; ukg", &none), ["UK Garage"]);
    assert_eq!(genres("Unknown", &none), Vec::<String>::new());
    let mine = IndexMap::from([("minimal".to_string(), "Minimal / Deep Tech".to_string())]);
    assert_eq!(genres("MINIMAL", &mine), ["Minimal / Deep Tech"]);
}

/// `style` takes each of these for a setting, and a rename in the schema must fail here first.
#[test]
fn every_style_setting_is_a_setting() {
    for key in STYLE_SETTINGS {
        assert!(settings::find(key).is_some(), "{key}");
    }
}

#[test]
fn every_credited_artist_is_found() {
    assert_eq!(credited_artists("Bicep feat. Clara La San"), ["bicep", "clara la san"]);
    assert_eq!(credited_artists("Fred again.. x Four Tet"), ["fred again..", "four tet"]);
}

#[test]
fn percentiles_interpolate() {
    let v = [120.0, 122.0, 124.0, 126.0, 128.0];
    assert_eq!(percentile(&v, 0.5), Some(124.0));
    assert_eq!(percentile(&v, 0.25), Some(122.0));
    assert_eq!(percentile(&v, 0.1), Some(120.8));
    assert_eq!(percentile(&[], 0.5), None);
}

#[test]
fn tempo_histogram_covers_the_core() {
    let mut v: Vec<f64> = (0..100).map(|i| 120.0 + (i % 10) as f64).collect();
    v.sort_by(f64::total_cmp);
    let t = tempo_section(&v);
    assert_eq!(t.bin_width, 2.0);
    assert_eq!(t.histogram.first().unwrap().bpm, 120.0);
    assert_eq!(t.histogram.iter().map(|b| b.count).sum::<usize>(), 100);
    let BpmRange { low: lo, high: hi } = t.core.unwrap();
    assert!((lo - 120.9).abs() < 1e-9 && (hi - 128.1).abs() < 1e-9, "{lo} {hi}");
}

#[test]
fn deciles_spread_a_set() {
    assert_eq!(decile(0, 20), 0);
    assert_eq!(decile(19, 20), 9);
    assert_eq!(decile(2, 3), 6);
}

// -----------------------------------------------------------------------------------------
// Properties: a report worked out from random exports and sets, against a model of them
// -----------------------------------------------------------------------------------------

use crate::model::{TrackColor, artist_credits};
use crate::sets::EntryOrigin;
use hegel::TestCase;
use hegel::generators as gs;

const ARTISTS: [&str; 6] = ["Bicep", "Four Tet", "bicep", "Bicep feat. Clara La San", "Floorplan, Robert Hood", ""];
// Mostly keys a wheel step apart, so sets mix in key as often as not.
const KEYS: [&str; 10] = ["8A", "8A", "9A", "8B", "7A", "3A", "10B", "1m", "", "junk"];
const GENRES: [&str; 6] = ["Techno", "techno / Deep House", "DnB", "", "Unknown", "UKG; House"];
const LABELS: [&str; 4] = ["Hessle Audio", "hessle  audio", "", "Ninja Tune"];
// Mostly tempos within 3% of each other, and some only at half or double time.
const BPMS: [f64; 11] = [0.0, 30.0, 124.0, 124.0, 125.0, 126.0, 122.5, 128.0, 174.0, 64.0, 62.0];
const PLAYLISTS: [&str; 4] = ["Warm-up", "warm-up", "Peak", "Old"];

/// A track as the test makes it: what the profile reads of it.
#[derive(Debug, Clone)]
struct GenTrack {
    artist: &'static str,
    bpm: f64,
    key: &'static str,
    genre: &'static str,
    label: &'static str,
    year: u16,
    rating: u8,
    coloured: bool,
    in_collection: bool,
    mood: Option<Mood>,
    cues: Option<(usize, usize, usize)>,
}

/// A set (or session) of the test's tracks, by index.
#[derive(Debug, Clone)]
struct GenSet {
    tracks: Vec<usize>,
    /// Days before today it was played (a declared set) or first archived (a session: `None`
    /// is one still only on a drive).
    age: Option<i64>,
    /// Positions entries gone from the library came before (sessions only).
    missing_at: Vec<usize>,
    unnamed: Vec<bool>,
}

#[derive(Debug, Clone)]
struct Scenario {
    tracks: Vec<GenTrack>,
    sets: Vec<GenSet>,
    /// Declared sets, else sessions standing in for them.
    declared: bool,
    /// Collection tracks with a second file (`Track-1.mp3`).
    dupes: Vec<usize>,
    playlists: Vec<(bool, &'static str)>,
    top: usize,
    min_set_tracks: usize,
    /// Days before today.
    since: Option<i64>,
    until: Option<i64>,
    /// Player settings (of [`STYLE_SETTINGS`] and [`STYLE_VALUES`]), each key once.
    style: Vec<(usize, usize)>,
}

const STYLE_VALUES: [&str; 5] = ["on", "off", "16", "wide", "10"];

fn scenario() -> impl hegel::PrintableGenerator<Scenario> {
    hegel::compose!(|tc| {
        let years = vec![0u16, 1987, 1999, 2012, 2024, loclib_model::timestamp::now().year() as u16, 2099];
        let track = hegel::compose!(|tc| {
            GenTrack {
                artist: tc.draw(gs::sampled_from(ARTISTS.to_vec())),
                bpm: tc.draw(gs::sampled_from(BPMS.to_vec())),
                key: tc.draw(gs::sampled_from(KEYS.to_vec())),
                genre: tc.draw(gs::sampled_from(GENRES.to_vec())),
                label: tc.draw(gs::sampled_from(LABELS.to_vec())),
                year: tc.draw(gs::sampled_from(years.clone())),
                rating: tc.draw(gs::integers::<u8>().max_value(5)),
                coloured: tc.draw(gs::booleans()),
                in_collection: tc.draw(gs::weighted_booleans(0.8)),
                mood: tc.draw(gs::optional(gs::sampled_from(vec![Mood::High, Mood::Mid, Mood::Low]))),
                cues: tc.draw(gs::optional(gs::tuples!(
                    gs::integers::<usize>().max_value(3),
                    gs::integers::<usize>().max_value(2),
                    gs::integers::<usize>().max_value(1)
                ))),
            }
        });
        let tracks: Vec<GenTrack> = tc.draw(gs::vecs(track).min_size(1).max_size(24));
        let n = tracks.len();
        let set = hegel::compose!(|tc| {
            let tracks: Vec<usize> = tc.draw(gs::vecs(gs::integers::<usize>().max_value(n - 1)).max_size(14));
            let len = tracks.len();
            let flags = |p: f64| gs::vecs(gs::weighted_booleans(p)).min_size(len).max_size(len);
            let missing: Vec<bool> = tc.draw(flags(0.15));
            GenSet {
                age: tc.draw(gs::optional(gs::integers::<i64>().min_value(0).max_value(400))),
                missing_at: (1..len).filter(|&p| missing[p]).collect(),
                unnamed: tc.draw(flags(0.1)),
                tracks,
            }
        });
        let days = || gs::optional(gs::integers::<i64>().min_value(0).max_value(400));
        Scenario {
            sets: tc.draw(gs::vecs(set).max_size(8)),
            declared: tc.draw(gs::booleans()),
            dupes: tc.draw(gs::vecs(gs::integers::<usize>().max_value(n - 1)).max_size(3)),
            playlists: tc.draw(gs::vecs(gs::tuples!(gs::booleans(), gs::sampled_from(PLAYLISTS.to_vec()))).max_size(5)),
            top: tc.draw(gs::integers::<usize>().min_value(1).max_value(6)),
            min_set_tracks: tc.draw(gs::integers::<usize>().min_value(2).max_value(6)),
            since: tc.draw(days()),
            until: tc.draw(days()),
            style: tc.draw(
                gs::vecs(gs::tuples!(
                    gs::integers::<usize>().max_value(STYLE_SETTINGS.len() - 1),
                    gs::integers::<usize>().max_value(STYLE_VALUES.len() - 1)
                ))
                .max_size(3),
            ),
            tracks,
        }
    })
}

fn gen_track(i: usize, g: &GenTrack) -> Track {
    Track {
        id: i as u32 + 1,
        title: format!("T{i}"),
        artist: g.artist.into(),
        bpm: g.bpm,
        key: g.key.into(),
        genre: g.genre.into(),
        label: g.label.into(),
        year: g.year,
        rating: g.rating,
        color: g.coloured.then_some(TrackColor::Red),
        duration_secs: 200,
        file_path: format!("/Contents/T{i}.mp3"),
        ..Track::default()
    }
}

fn builder(options: &ProfileOptions) -> Builder<'_> {
    Builder {
        options,
        files: Files { drives: &[], vault: None, cache: None, snapshots: Vec::new(), by_id: FxHashMap::default() },
        recs: Vec::new(),
        by_key: FxHashMap::default(),
        by_file: FxHashMap::default(),
        lists: Vec::new(),
        sets: Vec::new(),
        playlists: FxHashSet::default(),
        duplicate_files: 0,
        sources: Vec::new(),
        warnings: Vec::new(),
    }
}

/// A set the report should count: its tracks (by index), its day, and where entries gone
/// from the library were.
struct Played {
    tracks: Vec<usize>,
    date: Option<NaiveDate>,
    missing_at: Vec<usize>,
}

/// The report `s` makes, through the builder as [`build`] drives it (without reading any
/// drive or vault), and the sets it should count.
fn report_of(s: &Scenario, now: DateTime<Utc>) -> (ProfileReport, Vec<Played>) {
    let today = now.with_timezone(&Local).date_naive();
    let ago = |d: i64| today - chrono::Duration::days(d);
    let o = ProfileOptions {
        since: s.since.map(ago),
        until: s.until.map(ago),
        min_set_tracks: s.min_set_tracks,
        top: s.top,
        analysis: false,
        genre_aliases: IndexMap::new(),
        ..ProfileOptions::default()
    };
    let mut b = builder(&o);
    let tracks: Vec<Track> = s.tracks.iter().enumerate().map(|(i, g)| gen_track(i, g)).collect();
    let mut rows: Vec<Track> =
        (0..tracks.len()).filter(|&i| s.tracks[i].in_collection).map(|i| tracks[i].clone()).collect();
    for &d in s.dupes.iter().filter(|&&i| s.tracks[i].in_collection) {
        rows.push(Track { file_path: format!("/Contents/T{d}-1.mp3"), ..tracks[d].clone() });
    }
    let playlists = s
        .playlists
        .iter()
        .enumerate()
        .map(|(k, (is_folder, name))| crate::model::Playlist {
            id: k as u32 + 1,
            parent_id: None,
            name: name.to_string(),
            is_folder: *is_folder,
            sort_order: k as u32,
            track_ids: Vec::new(),
        })
        .collect();
    b.add_collection(&Library { tracks: rows, playlists, ..Library::default() }, Origin::Drive(0));

    let mut played = Vec::new();
    let too_short = if s.declared {
        for (k, set) in s.sets.iter().enumerate() {
            let date = ago(set.age.unwrap_or(0));
            let entries = set
                .tracks
                .iter()
                .zip(&set.unnamed)
                .map(|(&i, &unnamed)| {
                    let e = SetEntry { unnamed, ..SetEntry::from_track(&tracks[i], EntryOrigin::Session, None) };
                    let r = b.entry(&e);
                    b.recs[r].unnamed |= e.unnamed;
                    r
                })
                .collect();
            b.sets.push(SetData {
                id: format!("set{k}"),
                name: format!("Set {k}"),
                place: String::new(),
                date: Some(date),
                tracks: entries,
                missing_at: Vec::new(),
            });
            played.push(Played { tracks: set.tracks.clone(), date: Some(date), missing_at: Vec::new() });
        }
        0
    } else {
        let mut short = 0;
        let (mut sessions, mut archived) = (Vec::new(), FxHashSet::default());
        for (k, set) in s.sets.iter().enumerate() {
            let list = HistoryList {
                name: format!("HISTORY {k:03}"),
                path: format!("HISTORY {k:03}"),
                database: "device_library",
                tracks: set.tracks.iter().map(|&i| tracks[i].clone()).collect(),
                missing: set.missing_at.len(),
                missing_at: set.missing_at.clone(),
            };
            let first_seen = set.age.map(|d| now - chrono::Duration::days(d));
            // As `sets::session::gather_from` finds it: in a snapshot taken `first_seen`, or only on
            // the drive, recorded before the time it's gathered, which is after every snapshot.
            let id = list.fingerprint();
            if first_seen.is_some() {
                archived.insert(id.clone());
            }
            let gathered = now + chrono::Duration::seconds(1);
            let window = crate::sets::Window { after: None, before: first_seen.or(Some(gathered)), exact: false };
            sessions.push(crate::sets::session::of_list(id, &list, None, window));
            b.add_list(list, "Main".into(), Origin::Drive(0));
            let date = first_seen.map(|t| t.with_timezone(&Local).date_naive());
            let in_range = match date {
                Some(d) => o.since.is_none_or(|x| d >= x) && o.until.is_none_or(|x| d <= x),
                None => o.until.is_none(),
            };
            if set.tracks.len() < s.min_set_tracks {
                short += 1;
            } else if in_range {
                played.push(Played { tracks: set.tracks.clone(), date, missing_at: set.missing_at.clone() });
            }
        }
        crate::sets::session::newest_first(&mut sessions);
        assert_eq!(b.sessions_as_sets(&sessions, &archived), short);
        short
    };
    for (i, g) in s.tracks.iter().enumerate() {
        if let Some(&r) = b.by_key.get(&rec_key(&tracks[i])) {
            b.recs[r].mood = g.mood;
            b.recs[r].cues = g.cues.map(|(hot, memory, loops)| CueCounts { hot, memory, loops });
        }
    }
    let counted = if s.declared { Basis::Plays } else { Basis::History };
    let mut report = compute(&b, counted, too_short, now);
    let mut values: Vec<StyleValue> = Vec::new();
    for &(k, v) in &s.style {
        if !values.iter().any(|x| x.key == STYLE_SETTINGS[k]) {
            let (key, value) = (STYLE_SETTINGS[k].to_string(), STYLE_VALUES[v].to_string());
            values.push(StyleValue { label: key.clone(), value_label: value.clone(), key, value });
        }
    }
    report.style = (!values.is_empty()).then(|| StyleSection { source: "settings profile".into(), values });
    report.summary = summarise(&report);
    (report, played)
}

/// A track's sets, plays, sets opened and closed, and whether a set marks it unnamed.
type Counts = (usize, usize, usize, usize, bool);

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-9
}

fn valid_bpm(b: f64) -> bool {
    (40.0..=300.0).contains(&b)
}

fn name_of(i: usize, g: &GenTrack) -> String {
    gen_track(i, g).display_name()
}

/// A ranked section agrees with `counts` (normalised name to count) out of `known`: every
/// name it lists has its count and share, most counted first, and none left out has more.
fn check_ranked(what: &str, sec: &RankedSection, counts: &FxHashMap<String, usize>, known: usize, top: usize) {
    assert_eq!((sec.known, sec.distinct), (known, counts.len()), "{what}");
    assert_eq!(sec.top.len(), counts.len().min(top), "{what}: {:?}", sec.top);
    assert!(sec.top.windows(2).all(|w| w[0].count >= w[1].count), "{what}: {:?}", sec.top);
    for s in &sec.top {
        assert_eq!(counts.get(&normalize(&s.name)), Some(&s.count), "{what}: {s:?}");
        assert!(close(s.share, s.count as f64 / known as f64) && (0.0..=1.0).contains(&s.share), "{what}: {s:?}");
    }
    let listed: FxHashSet<String> = sec.top.iter().map(|s| normalize(&s.name)).collect();
    if let Some(last) = sec.top.last() {
        assert!(counts.iter().all(|(k, c)| listed.contains(k) || *c <= last.count), "{what}: {counts:?}");
    }
}

/// Whatever the library and sets (declared, or sessions standing in for them), the report's
/// numbers are the ones a direct count of the inputs gives: the sets in range, plays and
/// distinct tracks, tempo and key tallies, transitions (not across a missing entry or a
/// repeat), ranked genres, labels and artists, release years, signature tracks, cues and the
/// collection; every share is in [0, 1] and the headline counts what the basis counts.
#[hegel::test(test_cases = 200)]
fn prop_the_report_agrees_with_a_count_of_its_inputs(tc: TestCase) {
    let s = tc.draw(scenario());
    let now = loclib_model::timestamp::now();
    let (r, played) = report_of(&s, now);
    let g = &s.tracks;
    let none = IndexMap::new();

    // The pool: every play, else the collection.
    let mut pool: Vec<(usize, i32)> = Vec::new();
    for p in &played {
        let year = p.date.map_or(now.year(), |d| d.year());
        pool.extend(p.tracks.iter().map(|&i| (i, year)));
    }
    let basis = match (pool.is_empty(), s.declared) {
        (true, _) => Basis::Library,
        (false, true) => Basis::Plays,
        (false, false) => Basis::History,
    };
    assert_eq!(r.basis, basis);
    // The collection, each track once: what genres, artists, era and energy count.
    let owned: Vec<usize> = (0..g.len()).filter(|&i| g[i].in_collection).collect();
    if basis == Basis::Library {
        pool = owned.iter().map(|&i| (i, now.year())).collect();
    }

    // Sets.
    let distinct: FxHashSet<usize> = played.iter().flat_map(|p| p.tracks.iter().copied()).collect();
    let sets = &r.sets;
    assert_eq!(sets.count, played.len());
    assert_eq!(sets.plays, if basis == Basis::Library { 0 } else { pool.len() });
    assert_eq!(sets.distinct_tracks, distinct.len());
    assert_eq!(sets.longest, played.iter().map(|p| p.tracks.len()).max().unwrap_or(0));
    assert_eq!(sets.oldest, played.iter().filter_map(|p| p.date).min());
    assert_eq!(sets.newest, played.iter().filter_map(|p| p.date).max());
    assert_eq!(sets.not_archived, played.iter().filter(|p| p.date.is_none()).count());
    assert!(sets.list.iter().all(|i| i.harmonic_share.is_none_or(|h| (0.0..=1.0).contains(&h))));
    let mut lengths: Vec<(usize, Option<NaiveDate>)> = sets.list.iter().map(|i| (i.tracks, i.date)).collect();
    let mut want: Vec<(usize, Option<NaiveDate>)> = played.iter().map(|p| (p.tracks.len(), p.date)).collect();
    lengths.sort();
    want.sort();
    assert_eq!(lengths, want);
    if !s.declared {
        // Sessions newest first: those still on a drive, then by the day first archived.
        let dates: Vec<Option<NaiveDate>> = sets.list.iter().map(|i| i.date).collect();
        let in_order = |w: &[Option<NaiveDate>]| match (w[0], w[1]) {
            (Some(_), None) => false,
            (Some(a), Some(b)) => a >= b,
            (None, _) => true,
        };
        assert!(dates.windows(2).all(in_order), "{dates:?}");
    }

    // Tempo.
    let mut bpms: Vec<f64> = pool.iter().map(|&(i, _)| g[i].bpm).filter(|b| valid_bpm(*b)).collect();
    bpms.sort_by(f64::total_cmp);
    let t = &r.tempo;
    assert_eq!((t.tracks, t.min, t.max), (bpms.len(), bpms.first().copied(), bpms.last().copied()));
    assert_eq!(t.histogram.iter().map(|b| b.count).sum::<usize>(), bpms.len());
    assert!(t.histogram.windows(2).all(|w| close(w[1].bpm - w[0].bpm, t.bin_width)));
    if let (Some(core), Some(median), Some(lo), Some(hi)) = (t.core, t.median, t.min, t.max) {
        let (p25, p75) = (t.p25.unwrap(), t.p75.unwrap());
        assert!(lo <= core.low && core.low <= p25 && p25 <= median && median <= p75, "{t:?}");
        assert!(p75 <= core.high && core.high <= hi, "{t:?}");
    } else {
        assert!(bpms.is_empty() && t.histogram.is_empty(), "{t:?}");
    }

    // Transitions.
    let (mut transitions, mut keyed, mut harmonic, mut timed, mut genred, mut changes) = (0, 0, 0, 0, 0, 0);
    let mut moves: FxHashMap<(usize, usize), usize> = FxHashMap::default();
    for p in &played {
        let mut here = FxHashSet::default();
        for k in 1..p.tracks.len() {
            let (x, y) = (p.tracks[k - 1], p.tracks[k]);
            if x == y || p.missing_at.contains(&k) {
                continue;
            }
            here.insert((x, y));
            transitions += 1;
            if let (Some(a), Some(c)) = (Camelot::parse(g[x].key), Camelot::parse(g[y].key)) {
                keyed += 1;
                harmonic += usize::from(a.relation_with_boost(c).is_some());
            }
            timed += usize::from(valid_bpm(g[x].bpm) && valid_bpm(g[y].bpm));
            if let (Some(a), Some(c)) = (genres(g[x].genre, &none).first(), genres(g[y].genre, &none).first()) {
                genred += 1;
                changes += usize::from(normalize(a) != normalize(c));
            }
        }
        for m in here {
            *moves.entry(m).or_default() += 1;
        }
    }
    let m = &r.mixing;
    assert_eq!((m.transitions, m.keyed, m.timed, m.genred), (transitions, keyed, timed, genred));
    assert_eq!(m.same_key + m.adjacent + m.relative + m.energy_boost + m.clash, m.keyed);
    assert_eq!(m.keyed - m.clash, harmonic);
    assert_eq!(m.harmonic_share, share(harmonic, keyed));
    assert_eq!(m.genre_change_share, share(changes, genred));
    assert!(m.within_3pct.zip(m.within_6pct).is_none_or(|(a, b)| a <= b && b <= 1.0), "{m:?}");
    assert!(m.half_double <= m.timed);

    // Keys.
    let mut wheel = [0usize; 24];
    for &(i, _) in &pool {
        if let Some(k) = Camelot::parse(g[i].key) {
            wheel[k.order() as usize] += 1;
        }
    }
    let k = &r.keys;
    assert_eq!(k.wheel.iter().map(|w| w.count).collect::<Vec<_>>(), wheel);
    assert_eq!(k.tracks, wheel.iter().sum::<usize>());
    let key_counts: FxHashMap<String, usize> =
        k.wheel.iter().filter(|w| w.count > 0).map(|w| (normalize(&w.key), w.count)).collect();
    check_ranked(
        "keys",
        &RankedSection { known: k.tracks, distinct: key_counts.len(), top: k.top.clone() },
        &key_counts,
        k.tracks,
        s.top,
    );
    assert!(k.minor_share.is_none_or(|x| (0.0..=1.0).contains(&x)));

    // Energy: the collection's moods, played or not.
    let moods: Vec<Mood> = owned.iter().filter_map(|&i| g[i].mood).collect();
    match &r.energy {
        None => assert!(moods.is_empty()),
        Some(e) => {
            let part = |m: Mood| moods.iter().filter(|x| **x == m).count() as f64 / moods.len() as f64;
            assert_eq!(e.tracks, moods.len());
            assert!(close(e.high, part(Mood::High)) && close(e.mid, part(Mood::Mid)) && close(e.low, part(Mood::Low)));
            assert!(close(e.high + e.mid + e.low, 1.0));
        }
    }

    // Genres and artists (the collection, each track once), and labels (plays).
    let mut tallies: [(FxHashMap<String, usize>, usize); 3] = Default::default();
    let count = |(counts, known): &mut (FxHashMap<String, usize>, usize), names: Vec<String>| {
        *known += usize::from(!names.is_empty());
        for n in names {
            *counts.entry(normalize(&n)).or_default() += 1;
        }
    };
    for &i in &owned {
        count(&mut tallies[0], genres(g[i].genre, &none));
        count(&mut tallies[2], artist_credits(g[i].artist));
    }
    for &(i, _) in &pool {
        count(&mut tallies[1], Some(g[i].label.trim().to_string()).filter(|l| !l.is_empty()).into_iter().collect());
    }
    for ((what, sec), (counts, known)) in
        [("genres", &r.genres), ("labels", &r.labels), ("artists", &r.artists)].into_iter().zip(&tallies)
    {
        check_ranked(what, sec, counts, *known, s.top);
    }
    assert!(r.labels.top.iter().map(|l| l.share).sum::<f64>() <= 1.0 + 1e-9, "a track has one label");

    // Era: the collection, "recent" being this year or last.
    let years: Vec<(i32, i32)> = owned
        .iter()
        .map(|&i| (i32::from(g[i].year), now.year()))
        .filter(|(y, _)| *y >= 1900 && *y <= now.year() + 1)
        .collect();
    let e = &r.era;
    assert_eq!(e.tracks, years.len());
    assert_eq!((e.oldest, e.newest), (years.iter().map(|y| y.0).min(), years.iter().map(|y| y.0).max()));
    assert_eq!(e.decades.iter().map(|d| d.count).sum::<usize>(), years.len());
    assert!(e.decades.windows(2).all(|w| w[0].decade < w[1].decade) && e.decades.iter().all(|d| d.decade % 10 == 0));
    assert_eq!(e.recent_share, share(years.iter().filter(|(y, p)| *y >= p - 1).count(), years.len()));
    assert!(e.median_year.is_none_or(|y| e.oldest.unwrap() <= y && y <= e.newest.unwrap()));

    // Arc.
    let shaped = played.iter().filter(|p| p.tracks.iter().filter(|&&i| valid_bpm(g[i].bpm)).count() >= 6).count();
    assert_eq!(r.arc.sets, shaped);
    assert_eq!(r.arc.curve.len(), 10);
    if shaped > 0 {
        assert!(close(r.arc.builds + r.arc.steady + r.arc.winds_down, 1.0), "{:?}", r.arc);
        let (lo, hi) = (t.min.unwrap(), t.max.unwrap());
        for b in [r.arc.opening_bpm.unwrap(), r.arc.closing_bpm.unwrap()] {
            assert!(lo <= b && b <= hi, "{:?}", r.arc);
        }
    } else {
        assert!(r.arc.opening_bpm.is_none() && r.arc.curve.iter().all(Option::is_none));
    }

    // Signature: every track played, counted per set.
    let mut per: FxHashMap<usize, Counts> = FxHashMap::default();
    for (k, p) in played.iter().enumerate() {
        // Sessions don't mark tracks unnamed; declared sets are all counted, in order.
        let set = s.declared.then(|| &s.sets[k]);
        for &i in p.tracks.iter().collect::<FxHashSet<_>>() {
            per.entry(i).or_default().0 += 1;
        }
        for (pos, &i) in p.tracks.iter().enumerate() {
            let e = per.entry(i).or_default();
            e.1 += 1;
            e.4 |= set.is_some_and(|set| set.unnamed[pos]);
        }
        if let (Some(&first), Some(&last)) = (p.tracks.first(), p.tracks.last()) {
            per.entry(first).or_default().2 += 1;
            per.entry(last).or_default().3 += 1;
        }
    }
    let sig = &r.signature;
    let mut got: Vec<(String, Counts)> =
        sig.played.iter().map(|p| (p.name.clone(), (p.sets, p.plays, p.opened, p.closed, p.unnamed))).collect();
    let mut want: Vec<(String, Counts)> = per.iter().map(|(&i, c)| (name_of(i, &g[i]), *c)).collect();
    got.sort();
    want.sort();
    assert_eq!(got, want);
    assert!(sig.played.windows(2).all(|w| (w[0].sets, w[0].plays) >= (w[1].sets, w[1].plays)));
    let at_least_two = |f: fn(&Counts) -> usize| per.values().filter(|c| f(c) >= 2).count();
    assert_eq!(sig.tracks.len(), at_least_two(|c| c.0).min(s.top));
    assert_eq!(sig.openers.len(), at_least_two(|c| c.2).min(s.top));
    assert_eq!(sig.closers.len(), at_least_two(|c| c.3).min(s.top));
    assert!(sig.tracks.windows(2).all(|w| w[0].sets >= w[1].sets) && sig.tracks.iter().all(|t| t.sets >= 2));
    assert!(sig.openers.iter().all(|t| t.opened >= 2) && sig.closers.iter().all(|t| t.closed >= 2));
    assert_eq!(sig.transitions.len(), moves.values().filter(|n| **n >= 2).count().min(s.top));
    for st in &sig.transitions {
        let n = moves.iter().find(|((x, y), _)| name_of(*x, &g[*x]) == st.from && name_of(*y, &g[*y]) == st.to);
        assert_eq!(n.map(|(_, n)| *n), Some(st.sets), "{st:?}");
    }

    // Prep and the collection.
    let cued: Vec<(usize, usize, usize)> = owned.iter().filter_map(|&i| g[i].cues).collect();
    match &r.prep {
        None => assert!(cued.is_empty()),
        Some(p) => {
            let part =
                |f: fn(&(usize, usize, usize)) -> bool| cued.iter().filter(|c| f(c)).count() as f64 / cued.len() as f64;
            assert_eq!(p.tracks, cued.len());
            assert!(close(p.hot_cue_share, part(|c| c.0 > 0)) && close(p.memory_cue_share, part(|c| c.1 > 0)));
            assert!(close(p.loop_share, part(|c| c.2 > 0)));
            assert!(p.hot_cues_per_track.is_none_or(|h| (1.0..=3.0).contains(&h)));
        }
    }
    let c = &r.library;
    let n = owned.len();
    assert_eq!(c.tracks, n);
    assert_eq!(c.duplicate_files, s.dupes.iter().filter(|&&i| g[i].in_collection).count());
    let kinds = |folder: bool| {
        s.playlists.iter().filter(|p| p.0 == folder).map(|p| normalize(p.1)).collect::<FxHashSet<_>>().len()
    };
    assert_eq!((c.playlists, c.folders), (kinds(false), kinds(true)));
    assert_eq!(c.rated_share, share(owned.iter().filter(|&&i| g[i].rating > 0).count(), n));
    assert_eq!(c.coloured_share, share(owned.iter().filter(|&&i| g[i].coloured).count(), n));
    let played_owned = distinct.iter().filter(|&&i| g[i].in_collection).count();
    assert_eq!(c.played_share, if played.is_empty() { None } else { share(played_owned, n) });

    // The summary.
    let count = match basis {
        Basis::Library => format!("{n} tracks"),
        _ => format!("{} {}{}", played.len(), basis.unit(), if played.len() == 1 { "" } else { "s" }),
    };
    assert!(r.summary.headline.ends_with(&count), "{:?} doesn't end with {count:?}", r.summary.headline);
    assert_eq!(r.summary.headline.contains("BPM"), t.core.is_some(), "{}", r.summary.headline);
    let tags: Vec<&str> = r.summary.tags.iter().map(|t| t.id).collect();
    let harmonic_tag = m.keyed >= 20 && m.harmonic_share.is_some_and(|h| h >= 0.6);
    assert_eq!(tags.contains(&"harmonic"), harmonic_tag, "{m:?}");
    let repeats = sets.count >= 5 && sets.plays > 0 && sets.distinct_tracks as f64 / sets.plays as f64 >= 0.85;
    assert_eq!(tags.contains(&"rarely_repeats"), repeats);
    let setting = |key: &str| s.style.iter().find(|(k, _)| STYLE_SETTINGS[*k] == key).map(|(_, v)| STYLE_VALUES[*v]);
    assert_eq!(tags.contains(&"quantize_off"), setting("quantize") == Some("off"), "{:?}", s.style);
    assert_eq!(tags.contains(&"wide_tempo"), matches!(setting("tempo_range"), Some("16" | "wide")));
}

fn prefs_for(tc: &TestCase, r: &ProfileReport) -> ProfilePrefs {
    let names: Vec<String> = r.signature.played.iter().map(|p| p.name.clone()).collect();
    let some = |v: Vec<String>, n: usize| {
        if v.is_empty() { Vec::new() } else { tc.draw(gs::vecs(gs::sampled_from(v)).max_size(n)) }
    };
    let mut pins = names.clone();
    pins.push("Nobody - Nothing".into());
    let artists: Vec<String> = ARTISTS.iter().flat_map(|a| artist_credits(a)).collect();
    ProfilePrefs {
        sections: tc.draw(gs::optional(gs::btree_sets(gs::sampled_from(Section::ALL.to_vec())))),
        precision: if tc.draw(gs::booleans()) { Precision::Exact } else { Precision::Rounded },
        pinned: some(pins, 3),
        hidden: some(names, 2),
        // Up to every artist a small collection credits, so the artists can all be withheld.
        hidden_artists: some(artists, 3),
        genre_aliases: IndexMap::new(),
        headline: None,
        ..ProfilePrefs::default()
    }
}

/// Whether `x` is a whole number of `1 / units`.
fn rounded_to(x: f64, units: f64) -> bool {
    ((x * units).round() - x * units).abs() < 1e-6
}

/// The document of any report holds exactly the publishable sections the preferences publish that
/// have something to say (sessions never counted), rounded as asked: shares on the 5% (or 0.1%)
/// grid, in [0, 1] and adding up where they're parts of one whole, counts at most what they count,
/// each within a step of the report's number. It lists the top genres and the first artists not
/// hidden, in order.
#[hegel::test(test_cases = 200)]
fn prop_the_document_publishes_what_the_preferences_allow(tc: TestCase) {
    let s = tc.draw(scenario());
    let (mut r, _) = report_of(&s, loclib_model::timestamp::now());
    // The scenario's sets and library are small: counts as large as a real collection's too, so
    // a count is rounded at every step.
    for n in [&mut r.sets.count, &mut r.library.tracks, &mut r.library.playlists] {
        if let Some(x) = tc.draw(gs::optional(gs::integers::<usize>().max_value(20_000))) {
            *n = x;
        }
    }
    r.players = tc.draw(gs::vecs(gs::sampled_from(vec!["CDJ-3000".to_string(), "DJM-A9".into()])).max_size(2));
    let prefs = prefs_for(&tc, &r);
    let d = document(&r, &prefs);
    let on = prefs.published();
    let shows = |x: Section| on.contains(&x) && r.basis.publishes(x);
    // Whatever the preferences name, only the publishable sections go out.
    assert!(on.iter().all(|x| x.publishable()), "{on:?}");
    let json = serde_json::to_value(&d).unwrap();
    let fields: Vec<&String> = json.as_object().unwrap().keys().collect();
    let allowed = [
        "version",
        "generatedAt",
        "precision",
        "basis",
        "sets",
        "energy",
        "genres",
        "artists",
        "era",
        "library",
        "players",
    ];
    assert!(fields.iter().all(|f| allowed.contains(&f.as_str())), "{fields:?}");
    let units = match prefs.precision {
        Precision::Rounded => 20.0,
        Precision::Exact => 1000.0,
    };
    let share_ok = |x: f64| (0.0..=1.0).contains(&x) && rounded_to(x, units);
    // Rounded down to 5 in the tens, 50 in the hundreds, up to 5000 from ten thousand.
    let count_ok = |c: Count, n: usize| match (c, prefs.precision) {
        (Count::Exact { count }, Precision::Exact) => count == n as u64,
        (Count::Exact { count }, Precision::Rounded) => count == n as u64 && n < 10,
        (Count::AtLeast { at_least }, Precision::Rounded) if n >= 10 => {
            let (n, step) = (n as u64, 5 * 10u64.pow(n.ilog10().min(4) - 1));
            at_least <= n && n - at_least < step && at_least % step == 0
        }
        (Count::AtLeast { .. }, _) => false,
    };

    assert_eq!(d.sets.is_some(), shows(Section::Sets) && r.sets.count > 0);
    if let Some(sets) = &d.sets {
        assert!(count_ok(sets.count, r.sets.count), "{:?} for {}", sets.count, r.sets.count);
        assert_eq!(sets.since, r.sets.oldest.map(|d| d.year()));
        assert_eq!(sets.median_tracks, r.sets.median_tracks as u64);
    }
    assert_eq!(d.energy.is_some(), on.contains(&Section::Energy) && r.energy.is_some());
    // Shares of a whole each move less than a step to keep their sum; a share on its own, half one.
    let near = |x: f64, of: f64, steps: f64| (x - of).abs() <= steps / units + 1e-9;
    if let Some(e) = &d.energy {
        assert!([e.high, e.mid, e.low].iter().all(|x| share_ok(*x)) && close(e.high + e.mid + e.low, 1.0), "{e:?}");
        let want = r.energy.as_ref().unwrap();
        assert!(near(e.high, want.high, 1.0) && near(e.mid, want.mid, 1.0) && near(e.low, want.low, 1.0), "{e:?}");
    }
    assert_eq!(d.genres.is_some(), on.contains(&Section::Genres) && !r.genres.top.is_empty());
    for x in d.genres.iter().flatten() {
        assert!(share_ok(x.share) && r.genres.top.iter().take(5).any(|t| t.name == x.name), "{x:?}");
    }
    // Genres: the top five in order, less those too small to show at this precision.
    if let Some(genres) = &d.genres {
        let shown = |name: &str| genres.iter().any(|g| g.name == name);
        let (kept, dropped): (Vec<&Share>, Vec<&Share>) = r.genres.top.iter().take(5).partition(|t| shown(&t.name));
        let names: Vec<&String> = genres.iter().map(|g| &g.name).collect();
        assert_eq!(names, kept.iter().map(|t| &t.name).collect::<Vec<_>>());
        assert!(genres.iter().zip(&kept).all(|(g, t)| g.share > 0.0 && near(g.share, t.share, 1.0)), "{genres:?}");
        assert!(dropped.iter().all(|t| t.share < 1.0 / units), "{dropped:?}");
    }
    // Artists: the first five the DJ didn't hide, or none at all.
    let artists: Vec<&Share> = r.artists.top.iter().filter(|a| !prefs.is_hidden_artist(&a.name)).take(5).collect();
    assert_eq!(d.artists.is_some(), on.contains(&Section::Artists) && !artists.is_empty());
    if let Some(published) = &d.artists {
        let names: Vec<&String> = artists.iter().map(|a| &a.name).collect();
        assert_eq!(published.iter().map(|a| &a.name).collect::<Vec<_>>(), names);
        for (a, want) in published.iter().zip(&artists) {
            assert!(share_ok(a.share) && near(a.share, want.share, 0.5), "{a:?} of {want:?}");
        }
    }
    assert_eq!(d.era.is_some(), on.contains(&Section::Era) && r.era.tracks > 0);
    if let Some(e) = &d.era {
        assert_eq!(e.median_year, r.era.median_year);
        assert_eq!(e.recent.is_some(), r.era.recent_share.is_some());
        assert!(e.recent.zip(r.era.recent_share).is_none_or(|(x, of)| share_ok(x) && near(x, of, 0.5)), "{e:?}");
    }
    assert_eq!(d.library.is_some(), on.contains(&Section::Library) && r.library.tracks > 0);
    if let Some(c) = &d.library {
        assert!(count_ok(c.tracks, r.library.tracks) && count_ok(c.playlists, r.library.playlists));
    }
    let players = (on.contains(&Section::Players) && !r.players.is_empty()).then(|| r.players.clone());
    assert_eq!(d.players, players);
}

/// The tracks named `(artist, title, genre, year, mood)`, as a library's.
fn export_of(tracks: &[(&str, &str, &str, u16, Option<Mood>)]) -> (Library, Vec<Option<Mood>>) {
    let rows = tracks
        .iter()
        .enumerate()
        .map(|(i, (artist, title, genre, year, _))| Track {
            id: i as u32 + 1,
            artist: artist.to_string(),
            title: title.to_string(),
            genre: genre.to_string(),
            year: *year,
            bpm: 125.0,
            duration_secs: 300,
            file_path: format!("/Contents/{title}.mp3"),
            ..Track::default()
        })
        .collect();
    (Library { tracks: rows, ..Library::default() }, tracks.iter().map(|t| t.4).collect())
}

/// Genres, artists, era and energy count the collection, each track once: a track played in
/// every set counts as much as one never played, and a track played but not in the collection
/// (a dubplate kept only in a set) doesn't count. Tempo and labels still count plays.
#[test]
fn genres_artists_era_and_energy_count_each_collection_track_once() {
    let o = ProfileOptions { min_set_tracks: 1, ..ProfileOptions::default() };
    let mut b = builder(&o);
    let (lib, moods) = export_of(&[
        ("Bicep", "Glue", "Techno", 2017, Some(Mood::High)),
        ("Four Tet", "Two Thousand And Seventeen", "House", 1997, Some(Mood::Low)),
        ("Floorplan", "Never Grow Old", "House", 2014, None),
    ]);
    b.add_collection(&lib, Origin::Drive(0));
    for (i, m) in moods.into_iter().enumerate() {
        b.recs[i].mood = m;
    }
    let dubplate = b.entry(&SetEntry {
        artist: "Unknown".into(),
        title: "Dubplate".into(),
        genre: "Jungle".into(),
        year: 2025,
        bpm: 170.0,
        ..SetEntry::added("Unknown - Dubplate")
    });
    b.recs[dubplate].mood = Some(Mood::High);
    // "Glue" five times in each of three sets, then the dubplate.
    for k in 0..3 {
        b.sets.push(SetData {
            id: format!("set{k}"),
            name: format!("Set {k}"),
            place: String::new(),
            date: Some(NaiveDate::from_ymd_opt(2026, 1, 1 + k).unwrap()),
            tracks: vec![0, 0, 0, 0, 0, dubplate],
            missing_at: Vec::new(),
        });
    }
    let r = compute(&b, Basis::Plays, 0, loclib_model::timestamp::now());
    assert_eq!(r.basis, Basis::Plays);

    let shares = |s: &RankedSection| s.top.iter().map(|x| (x.name.clone(), x.count)).collect::<Vec<_>>();
    assert_eq!(r.genres.known, 3);
    assert_eq!(shares(&r.genres), [("House".to_string(), 2), ("Techno".to_string(), 1)]);
    assert_eq!(r.artists.known, 3);
    assert_eq!(
        shares(&r.artists),
        [("Bicep".to_string(), 1), ("Floorplan".to_string(), 1), ("Four Tet".to_string(), 1)]
    );
    assert_eq!(r.era.tracks, 3);
    assert_eq!(r.era.decades, [DecadeCount { decade: 1990, count: 1 }, DecadeCount { decade: 2010, count: 2 }]);
    assert_eq!(r.era.median_year, Some(2014));
    // Two collection tracks have phrase analysis, one played and one not: half high, half low.
    let e = r.energy.as_ref().expect("the collection's moods");
    assert_eq!((e.tracks, e.high, e.mid, e.low), (2, 0.5, 0.0, 0.5));

    // What was played still counts plays: 18 of them, the dubplate's tempo among them.
    assert_eq!((r.sets.plays, r.tempo.tracks, r.tempo.max), (18, 18, Some(170.0)));
}

/// A collaboration counts for each of its acts, whatever order it names them in, when the
/// collection credits each alone; a duo nobody is credited half of stays one act.
#[test]
fn a_collaboration_counts_for_each_act_credited_alone() {
    let o = ProfileOptions::default();
    let mut b = builder(&o);
    let (lib, _) = export_of(&[
        ("Ninajirachi", "Solo", "", 0, None),
        ("Porter Robinson", "Also Solo", "", 0, None),
        ("Ninajirachi & Porter Robinson", "Together", "", 0, None),
        ("Porter Robinson x Ninajirachi", "Together Again", "", 0, None),
        ("Chase & Status", "Duo", "", 0, None),
        ("Porter Robinson & Status", "Guest", "", 0, None),
    ]);
    b.add_collection(&lib, Origin::Drive(0));
    let shares = |r: &ProfileReport| -> Vec<(String, usize)> {
        r.artists.top.iter().map(|x| (x.name.clone(), x.count)).collect()
    };
    let r = compute(&b, Basis::Plays, 0, loclib_model::timestamp::now());
    assert_eq!(r.artists.known, 6);
    // Porter Robinson alone is enough to split "Porter Robinson & Status"; Chase & Status has neither.
    let want = [("Porter Robinson", 4), ("Ninajirachi", 3), ("Chase & Status", 1), ("Status", 1)];
    assert_eq!(shares(&r), want.map(|(n, c)| (n.to_string(), c)));

    // The DJ's choices come first.
    let o = ProfileOptions {
        artists_together: vec!["porter robinson & STATUS".into()],
        artists_apart: vec!["Chase & Status".into()],
        ..ProfileOptions::default()
    };
    let mut b = builder(&o);
    b.add_collection(&lib, Origin::Drive(0));
    let r = compute(&b, Basis::Plays, 0, loclib_model::timestamp::now());
    let want =
        [("Ninajirachi", 3), ("Porter Robinson", 3), ("Chase", 1), ("Porter Robinson & Status", 1), ("Status", 1)];
    assert_eq!(shares(&r), want.map(|(n, c)| (n.to_string(), c)));
}

/// A collaboration is kept together or split by its credit, in any case or spacing, one choice at
/// a time; only a collaboration can be, and only a choice made can be taken back.
#[test]
fn collaborations_are_kept_together_or_split_as_chosen() {
    let mut p = ProfilePrefs::default();
    let u = |together: &[&str], apart: &[&str], unsplit: &[&str]| PrefsUpdate {
        together: together.iter().map(|s| s.to_string()).collect(),
        apart: apart.iter().map(|s| s.to_string()).collect(),
        unsplit: unsplit.iter().map(|s| s.to_string()).collect(),
        ..Default::default()
    };
    p.apply(&u(&["Above & Beyond"], &["Chase & Status"], &[])).unwrap();
    assert_eq!(
        (p.artists_together.as_slice(), p.artists_apart.as_slice()),
        (&["Above & Beyond".to_string()][..], &["Chase & Status".to_string()][..])
    );
    // Choosing again moves it.
    p.apply(&u(&[], &["above  & beyond"], &[])).unwrap();
    assert!(p.artists_together.is_empty());
    assert_eq!(p.artists_apart, ["Chase & Status", "above  & beyond"]);
    p.apply(&u(&[], &[], &["Above & Beyond", "CHASE & STATUS"])).unwrap();
    assert!(p.artists_apart.is_empty());
    assert!(matches!(p.apply(&u(&[], &[], &["Above & Beyond"])), Err(Error::NotFound(_))));
    let one = p.apply(&u(&["Bicep"], &[], &[])).unwrap_err().to_string();
    assert!(one.contains("isn't a collaboration"), "{one}");
}

/// A document says when it was made to the millisecond, whatever the clock's resolution: the
/// same report written twice is the same length (chrono's own format drops trailing zeros).
#[hegel::test(test_cases = 100)]
fn prop_a_document_is_dated_to_the_millisecond(tc: TestCase) {
    let o = ProfileOptions {
        since: None,
        until: None,
        min_set_tracks: 1,
        top: 5,
        analysis: false,
        genre_aliases: IndexMap::new(),
        ..ProfileOptions::default()
    };
    let second = |nanos| DateTime::from_timestamp(1_760_000_000, nanos).unwrap().naive_utc();
    let at = tc.draw(gs::default::<DateTime<Utc>>().min_value(second(0)).max_value(second(999_999_999)));
    let doc = document::document(&compute(&builder(&o), Basis::History, 0, at), &ProfilePrefs::default());
    let json = serde_json::to_value(&doc).unwrap();
    let millis = at.timestamp_subsec_millis();
    assert_eq!(json["generatedAt"], format!("2025-10-09T08:53:20.{millis:03}Z"), "{at:?}");
}

/// Options read from JSON take their default for every field left out, and the value given for
/// the rest.
#[hegel::test(test_cases = 100)]
fn prop_options_left_out_take_their_defaults(tc: TestCase) {
    let day = || gs::optional(gs::integers::<u32>().min_value(1).max_value(28));
    let date = |d: Option<u32>| d.and_then(|d| NaiveDate::from_ymd_opt(2026, 2, d));
    let given = ProfileOptions {
        since: date(tc.draw(day())),
        until: date(tc.draw(day())),
        min_set_tracks: tc.draw(gs::integers::<usize>().max_value(50)),
        top: tc.draw(gs::integers::<usize>().max_value(50)),
        analysis: tc.draw(gs::booleans()),
        genre_aliases: match tc.draw(gs::booleans()) {
            true => IndexMap::from([("dnb".to_string(), "DnB".to_string())]),
            false => IndexMap::new(),
        },
        artists_together: tc.draw(gs::vecs(gs::sampled_from(vec!["Above & Beyond".to_string()])).max_size(1)),
        artists_apart: tc.draw(gs::vecs(gs::sampled_from(vec!["Chase & Status".to_string()])).max_size(1)),
    };
    let fields =
        ["since", "until", "min_set_tracks", "top", "analysis", "genre_aliases", "artists_together", "artists_apart"];
    let left_out: Vec<&str> = tc.draw(gs::vecs(gs::sampled_from(fields.to_vec())).max_size(fields.len()));
    let mut json = serde_json::to_value(&given).unwrap();
    let defaults = serde_json::to_value(ProfileOptions::default()).unwrap();
    let mut want = json.clone();
    for f in &left_out {
        json.as_object_mut().unwrap().remove(*f);
        want[*f] = defaults[*f].clone();
    }
    let read: ProfileOptions = serde_json::from_value(json).unwrap();
    assert_eq!(serde_json::to_value(&read).unwrap(), want, "left out {left_out:?}");
}

/// Each trait the summary claims is there exactly when its numbers clear the bar: enough
/// transitions, plays, sets or tracks to go on, and a share (or year) past its threshold.
#[hegel::test(test_cases = 300)]
fn prop_each_trait_is_claimed_exactly_when_its_numbers_clear_the_bar(tc: TestCase) {
    let o = ProfileOptions { analysis: false, ..ProfileOptions::default() };
    let now = loclib_model::timestamp::now();
    let mut r = compute(&builder(&o), Basis::Plays, 0, now);
    let count = || gs::integers::<usize>().max_value(40);
    // The thresholds themselves come up as often as values between them.
    let share = || {
        hegel::one_of!(
            gs::sampled_from(vec![0.0, 0.5, 0.6, 0.8, 0.85, 1.0]),
            gs::floats::<f64>().min_value(0.0).max_value(1.0)
        )
    };
    let m = &mut r.mixing;
    (m.keyed, m.harmonic_share) = (tc.draw(count()), tc.draw(gs::optional(share())));
    (m.timed, m.within_3pct) = (tc.draw(count()), tc.draw(gs::optional(share())));
    (m.genred, m.genre_change_share) = (tc.draw(count()), tc.draw(gs::optional(share())));
    r.genres.known = tc.draw(count());
    r.genres.top = tc
        .draw(gs::optional(share()))
        .map(|share| Share { name: "Techno".into(), count: 1, share })
        .into_iter()
        .collect();
    (r.arc.sets, r.arc.builds) = (tc.draw(gs::integers::<usize>().max_value(6)), tc.draw(share()));
    let year = now.year();
    r.era.tracks = tc.draw(count());
    r.era.recent_share = tc.draw(gs::optional(share()));
    r.era.median_year = tc.draw(gs::optional(gs::integers::<i32>().min_value(year - 20).max_value(year)));
    r.sets.count = tc.draw(gs::integers::<usize>().max_value(10));
    r.sets.plays = tc.draw(count());
    r.sets.distinct_tracks = tc.draw(gs::integers::<usize>().max_value(r.sets.plays));
    let signature = tc.draw(gs::optional(gs::integers::<usize>().max_value(r.sets.count)));
    r.signature.tracks = signature
        .map(|sets| PlayedTrack {
            name: "Bicep - Glue".into(),
            artist: "Bicep".into(),
            title: "Glue".into(),
            sets,
            plays: sets,
            opened: 0,
            closed: 0,
            unnamed: false,
        })
        .into_iter()
        .collect();
    r.prep = tc.draw(gs::optional(gs::tuples!(count(), share()))).map(|(tracks, hot_cue_share)| PrepSection {
        tracks,
        hot_cue_share,
        ..PrepSection::default()
    });

    let tags: Vec<&str> = summarise(&r).tags.iter().map(|t| t.id).collect();
    let (m, sets) = (&r.mixing, &r.sets);
    let at_least = |x: Option<f64>, bar: f64| x.is_some_and(|x| x >= bar);
    let want = [
        ("harmonic", m.keyed >= 20 && at_least(m.harmonic_share, 0.6)),
        ("smooth_tempo", m.timed >= 20 && at_least(m.within_3pct, 0.8)),
        ("genre_hopping", m.genred >= 20 && at_least(m.genre_change_share, 0.5)),
        ("focused", r.genres.known >= 20 && at_least(r.genres.top.first().map(|t| t.share), 0.6)),
        ("builds", r.arc.sets >= 3 && r.arc.builds >= 0.5),
        ("fresh", r.era.tracks >= 20 && at_least(r.era.recent_share, 0.5)),
        ("digger", r.era.tracks >= 20 && r.era.median_year.is_some_and(|y| y <= year - 10)),
        (
            "rarely_repeats",
            sets.count >= 5 && sets.plays > 0 && sets.distinct_tracks as f64 / sets.plays as f64 >= 0.85,
        ),
        ("signature", sets.count >= 4 && signature.is_some_and(|n| n as f64 / sets.count as f64 >= 0.5)),
        ("prepared", r.prep.as_ref().is_some_and(|p| p.tracks >= 20 && p.hot_cue_share >= 0.8)),
    ];
    let claimed: Vec<&str> = want.iter().filter(|(_, earned)| *earned).map(|(id, _)| *id).collect();
    assert_eq!(tags, claimed, "{:?} {:?} {:?} {:?} {:?}", r.mixing, r.genres, r.arc, r.era, r.prep);
}

const REC_FILES: [&str; 4] = ["", "/Contents/a.mp3", "/contents/A.mp3", "/Contents/b.mp3"];
/// A track's year, the release date its tags give, and the year the profile should read.
const RELEASES: [(u16, &str, Option<i32>); 7] = [
    (0, "", None),
    (2001, "", Some(2001)),
    (2001, "1999-01-01", Some(2001)),
    (0, "2003-04-05", Some(2003)),
    (0, "20", None),
    (0, "abcd-01", None),
    (0, "1850-01-01", None),
];

/// Every track added is one recording per artist, title and length, or per file when it has
/// neither artist nor title; its file finds it (a track without one isn't found by file). A
/// recording keeps the first track's tags and release year, and its analysis is read from the
/// first library that has an analysis file for it.
#[hegel::test(test_cases = 300)]
fn prop_recordings_are_told_apart_by_their_tags_or_else_their_file(tc: TestCase) {
    let track = hegel::compose!(|tc| {
        let (year, release_date, _) = tc.draw(gs::sampled_from(RELEASES.to_vec()));
        let analyze = tc.draw(gs::sampled_from(vec!["", "/PIONEER/USBANLZ/P001/0001/ANLZ0000.DAT"]));
        let t = Track {
            artist: tc.draw(gs::sampled_from(vec!["", "Bicep"])).into(),
            title: tc.draw(gs::sampled_from(vec!["", "Glue"])).into(),
            duration_secs: tc.draw(gs::sampled_from(vec![200, 300])),
            file_path: tc.draw(gs::sampled_from(REC_FILES.to_vec())).into(),
            analyze_path: analyze.into(),
            year,
            release_date: release_date.into(),
            ..Track::default()
        };
        (t, tc.draw(gs::integers::<usize>().max_value(2)))
    });
    let added: Vec<(Track, usize)> = tc.draw(gs::vecs(track).max_size(10));
    let o = ProfileOptions::default();
    let mut b = builder(&o);
    let recs: Vec<usize> = added.iter().map(|(t, d)| b.rec(t, Some(Origin::Drive(*d)))).collect();

    let key = |t: &Track| match t.artist.is_empty() && t.title.is_empty() {
        true => format!("file {}", paths::file_key(&t.file_path)),
        false => t.fingerprint_key(),
    };
    let keys: FxHashSet<String> = added.iter().map(|(t, _)| key(t)).collect();
    assert_eq!(b.recs.len(), keys.len());
    for (k, (t, _)) in added.iter().enumerate() {
        let same: Vec<usize> = (0..added.len()).filter(|&j| key(&added[j].0) == key(t)).collect();
        let first = &added[same[0]].0;
        assert_eq!(recs[k], recs[same[0]], "{t:?}");
        let r = &b.recs[recs[k]];
        assert_eq!(
            (&r.track.artist, &r.track.title, &r.track.file_path),
            (&first.artist, &first.title, &first.file_path)
        );
        let want_year = RELEASES.iter().find(|(y, d, _)| *y == first.year && *d == first.release_date).unwrap().2;
        assert_eq!(r.year, want_year, "{first:?}");
        let analysed = same.iter().find(|&&j| !added[j].0.analyze_path.is_empty()).map(|&j| added[j].1);
        let origin = r.origin.map(|o| match o {
            Origin::Drive(d) => d,
            Origin::Snapshot(_) | Origin::Collection => unreachable!("only drives were added"),
        });
        assert_eq!(origin, analysed, "{t:?}");
        let by_file = (!t.file_path.is_empty()).then(|| paths::file_key(&t.file_path));
        if let Some(f) = &by_file {
            let first_with_file = added.iter().position(|(u, _)| paths::file_key(&u.file_path) == *f).unwrap();
            assert_eq!(b.by_file[f], recs[first_with_file]);
        }
    }
    let files: FxHashSet<String> =
        added.iter().filter(|(t, _)| !t.file_path.is_empty()).map(|(t, _)| paths::file_key(&t.file_path)).collect();
    assert_eq!(b.by_file.len(), files.len());
}

/// Without declared sets, a log imported from another tool stands in for a set on the day it
/// was played, when that's in range and it has `min_set_tracks` or more tracks (those shorter
/// are counted, those dismissed left out). Its entries are the library's tracks by file, else
/// tracks made of what the entry kept, with no analysis to read.
#[hegel::test(test_cases = 200)]
fn prop_imported_logs_count_on_the_day_they_were_played(tc: TestCase) {
    let now = loclib_model::timestamp::now();
    let today = now.with_timezone(&Local).date_naive();
    let days = || gs::optional(gs::integers::<i64>().min_value(0).max_value(20));
    let ago = |d: i64| today - chrono::Duration::days(d);
    let o = ProfileOptions {
        since: tc.draw(days()).map(ago),
        until: tc.draw(days()).map(ago),
        min_set_tracks: tc.draw(gs::integers::<usize>().min_value(1).max_value(4)),
        analysis: false,
        ..ProfileOptions::default()
    };
    let mut b = builder(&o);
    let tracks: Vec<Track> = (0..4)
        .map(|i| Track {
            artist: "Bicep".into(),
            title: format!("T{i}"),
            duration_secs: 200,
            file_path: format!("/Contents/T{i}.mp3"),
            ..Track::default()
        })
        .collect();
    b.add_collection(&Library { tracks: tracks.clone(), ..Library::default() }, Origin::Drive(0));
    // 4: an entry whose track isn't in the library, and kept no file.
    let entry = |i: usize| match tracks.get(i) {
        Some(t) => SetEntry::from_track(t, EntryOrigin::Session, None),
        None => SetEntry {
            title: "Gone".into(),
            file: None,
            ..SetEntry::from_track(&tracks[0], EntryOrigin::Session, None)
        },
    };
    let log = gs::tuples!(
        gs::integers::<i64>().min_value(0).max_value(20),
        gs::vecs(gs::integers::<usize>().max_value(4)).max_size(6),
        gs::weighted_booleans(0.2)
    );
    let logs: Vec<(i64, Vec<usize>, bool)> = tc.draw(gs::vecs(log).max_size(5));
    let sessions: Vec<Session> = logs
        .iter()
        .enumerate()
        .map(|(k, (age, entries, dismissed))| {
            let after = now - chrono::Duration::days(*age);
            Session {
                id: format!("log{k}"),
                name: format!("Friday {k}"),
                path: format!("Friday {k}"),
                source: "beat_link_trigger".into(),
                drives: Vec::new(),
                first_seen_on: None,
                window: crate::sets::Window {
                    after: Some(after),
                    before: Some(after + chrono::Duration::hours(2)),
                    exact: true,
                },
                tracks: entries.iter().map(|&i| entry(i)).collect(),
                missing: 0,
                sets: Vec::new(),
                dismissed: *dismissed,
            }
        })
        .collect();
    let short = b.sessions_as_sets(&sessions, &FxHashSet::default());

    let kept: Vec<&(i64, Vec<usize>, bool)> = logs.iter().filter(|l| !l.2).collect();
    assert_eq!(short, kept.iter().filter(|l| l.1.len() < o.min_set_tracks).count());
    let want: Vec<(String, NaiveDate, &Vec<usize>)> = logs
        .iter()
        .enumerate()
        .filter(|(_, (_, entries, dismissed))| !dismissed && entries.len() >= o.min_set_tracks)
        .map(|(k, (age, entries, _))| {
            (format!("log{k}"), (now - chrono::Duration::days(*age)).with_timezone(&Local).date_naive(), entries)
        })
        .filter(|(_, d, _)| o.since.is_none_or(|x| *d >= x) && o.until.is_none_or(|x| *d <= x))
        .collect();
    assert_eq!(b.sets.len(), want.len());
    for (set, (id, date, entries)) in b.sets.iter().zip(&want) {
        assert_eq!((&set.id, set.date, set.place.as_str()), (id, Some(*date), "beat_link_trigger"));
        assert!(set.missing_at.is_empty());
        assert_eq!(set.tracks.len(), entries.len());
        for (&r, &i) in set.tracks.iter().zip(entries.iter()) {
            match i {
                4 => assert!(b.recs[r].track.title == "Gone" && b.recs[r].origin.is_none() && !b.recs[r].in_collection),
                _ => assert_eq!(r, b.by_key[&rec_key(&tracks[i])]),
            }
        }
    }
}

/// A genre's name in title case reads the same but for case, with its spaces and hyphens where
/// they were (an empty piece, as in `Tech-`, stays empty), and every piece starts with a capital.
#[hegel::test(test_cases = 300)]
fn prop_title_case_changes_only_the_case(tc: TestCase) {
    let piece = gs::sampled_from(vec!["", "deep", "HOUSE", "uk", "UKG", "dnb2", "tEcH", "2step"]);
    let parts: Vec<(&str, &str)> =
        tc.draw(gs::vecs(gs::tuples!(piece, gs::sampled_from(vec![" ", "-"]))).min_size(1).max_size(5));
    let raw: String = parts.iter().map(|(p, sep)| format!("{p}{sep}")).collect::<String>();
    let raw = &raw[..raw.len() - 1];
    let titled = title_case(raw);
    assert!(titled.eq_ignore_ascii_case(raw), "{raw:?} -> {titled:?}");
    for p in titled.split([' ', '-']) {
        assert!(!p.starts_with(|c: char| c.is_ascii_lowercase()), "{raw:?} -> {titled:?}");
    }
}
