use locallibrary::sets::{EntryOrigin, SetEntry};
use rustc_hash::FxHashSet;

use super::super::app::testing::{library, set, track};
use super::*;

/// The sidebar's rows for `level`, as [`super::tree`] lists them.
fn tree(lib: &Library, level: &NodeId, groups: &FxHashMap<Category, Vec<Group>>) -> Vec<Node> {
    super::tree(lib, level, groups, &children(lib))
}

fn by_id(lib: &Library) -> FxHashMap<u32, usize> {
    lib.tracks.iter().enumerate().map(|(i, t)| (t.id, i)).collect()
}

fn summary(gs: &[Group]) -> Vec<(String, Vec<usize>)> {
    gs.iter().map(|g| (g.label.clone(), g.tracks.clone())).collect()
}

#[test]
fn groups_tracks_by_category() {
    let lib = library();
    let ids = by_id(&lib);
    let (copy_of, copies) = duplicates(&lib);
    let problems = Problems { missing: None, copy_of, copies };
    let g = |cat| summary(&groups(&lib, cat, &ids, &problems, None, &[], &Collabs::default()));
    // Case and spacing don't split an artist; the first spelling names the group.
    assert_eq!(g(Category::Artist), [("Daft Punk".into(), vec![0, 3]), ("floorplan".into(), vec![1, 2])]);
    assert_eq!(g(Category::Album), [("No album".into(), vec![0, 1, 2, 3])]);
    // Am and 8A are the same key; round the wheel from 1A.
    assert_eq!(g(Category::Key), [("3B  Db".into(), vec![2]), ("8A  Am".into(), vec![0, 1, 3])]);
    assert_eq!(
        g(Category::Bpm),
        [("120–124".into(), vec![0, 2, 3]), ("125–129".into(), vec![1])],
        "124.9 is in the 120 band"
    );
    assert_eq!(
        g(Category::Rating),
        [("★★★★★".into(), vec![0, 3]), ("★★★··".into(), vec![1]), ("Unrated".into(), vec![2])]
    );
    assert_eq!(g(Category::Colour), [("Aqua".into(), vec![0, 3]), ("No colour".into(), vec![1, 2])]);
    assert_eq!(
        g(Category::Added),
        [("2026-09".into(), vec![0, 3]), ("2025-01".into(), vec![1]), ("Unknown".into(), vec![2])]
    );
    assert_eq!(g(Category::History), [("HISTORY 001".into(), vec![2, 1])]);
    assert_eq!(g(Category::Problems), [("Duplicates".into(), vec![0, 3])]);
    let problems = Problems { missing: Some(vec![false, true, false, false]), ..problems };
    assert_eq!(
        summary(&groups(&lib, Category::Problems, &ids, &problems, None, &[], &Collabs::default()))[0],
        ("Missing files".into(), vec![1])
    );
    assert_eq!(problems.others(0).collect::<Vec<_>>(), [3]);
    assert!(problems.is_missing(1) && !problems.is_missing(0));
}

/// Browse › Artist has a track in the folder of each artist it credits and each remixer, a
/// collaboration split when one of its artists is credited alone and kept whole when neither is,
/// unless the DJ chose otherwise; each folder named as the library spells it most.
#[test]
fn an_artist_folder_holds_their_collaborations_and_remixes() {
    let mut lib = library();
    let mut remix = track(9, "Someone Else", "Language (Porter Robinson Remix)");
    remix.mix_name = String::new();
    let mut fielded = track(10, "Someone Else", "Shelter");
    fielded.remixer = "Ninajirachi & Porter Robinson".into();
    lib.tracks = vec![
        track(1, "Ninajirachi", "Solo"),
        track(2, "PORTER ROBINSON", "Also Solo"),
        track(3, "Porter Robinson", "Again"),
        track(4, "Ninajirachi & Porter Robinson", "Together"),
        track(5, "Porter Robinson x Status", "Guest"),
        track(6, "Chase & Status", "Duo"),
        remix,
        fielded,
        track(11, "", "Untitled"),
    ];
    let ids = by_id(&lib);
    let artists = |c: &Collabs| summary(&groups(&lib, Category::Artist, &ids, &Problems::default(), None, &[], c));
    let s = |v: &[(&str, &[usize])]| v.iter().map(|(n, t)| (n.to_string(), t.to_vec())).collect::<Vec<_>>();
    assert_eq!(
        artists(&Collabs::default()),
        s(&[
            ("Chase & Status", &[5]),
            ("Ninajirachi", &[0, 3, 7]),
            ("Porter Robinson", &[1, 2, 3, 4, 6, 7]),
            ("Someone Else", &[6, 7]),
            ("Status", &[4]),
            ("Unknown artist", &[8]),
        ])
    );
    // The DJ's choices: kept together, and split whoever is known alone.
    let chosen = Collabs { together: vec!["porter robinson X status".into()], apart: vec!["Chase & Status".into()] };
    assert_eq!(
        artists(&chosen),
        s(&[
            ("Chase", &[5]),
            ("Ninajirachi", &[0, 3, 7]),
            ("Porter Robinson", &[1, 2, 3, 6, 7]),
            ("Porter Robinson x Status", &[4]),
            ("Someone Else", &[6, 7]),
            ("Status", &[5]),
            ("Unknown artist", &[8]),
        ])
    );
    // What the actions menu offers to change: the collaboration crediting the folder's artist.
    let rule = Collabs::default().rule(&lib);
    assert_eq!(
        collab_of(&lib.tracks[3], Some("ninajirachi"), &rule),
        Some(("Ninajirachi & Porter Robinson".into(), true))
    );
    assert_eq!(collab_of(&lib.tracks[5], None, &rule), Some(("Chase & Status".into(), false)));
    assert_eq!(collab_of(&lib.tracks[7], None, &rule), Some(("Ninajirachi & Porter Robinson".into(), true)));
    assert_eq!(collab_of(&lib.tracks[0], None, &rule), None);
}

#[test]
fn sets_hold_their_tracks_on_the_drive_newest_first() {
    let lib = library();
    let ids = by_id(&lib);
    let entry = |i: usize| SetEntry::from_track(&lib.tracks[i], EntryOrigin::Session, None);
    // Played from another drive; on this one, in other case.
    let elsewhere = SetEntry { file: Some("/Contents/elsewhere.mp3".into()), ..entry(0) };
    let shouted = SetEntry { file: Some("/CONTENTS/2.MP3".into()), ..entry(0) };
    let friday = set(
        "3m2friday2222",
        "2026-10-03",
        Some("Friday at the Warehouse"),
        Some("Warehouse"),
        vec![entry(2), elsewhere, entry(0)],
    );
    let mut early = set("3m2early22222", "2026-10-03", None, None, vec![shouted]);
    early.created_at = friday.created_at - chrono::Duration::hours(1);
    let typed = SetEntry::added("Floorplan - Never Grow Old");
    let corsica = set("3lzcorsica222", "2026-09-12", None, Some("Corsica Studios"), vec![typed, entry(1)]);
    let sets = [corsica, early, friday];
    let g = groups(&lib, Category::Sets, &ids, &Problems::default(), None, &sets, &Collabs::default());
    let shown: Vec<_> = g.iter().map(|g| (g.key.as_str(), g.label.as_str(), g.tracks.clone(), g.left_out)).collect();
    assert_eq!(
        shown,
        [
            ("3m2friday2222", "2026-10-03 Friday at the Warehouse", vec![2, 0], 1),
            ("3m2early22222", "2026-10-03", vec![1], 0),
            ("3lzcorsica222", "2026-09-12 Corsica Studios", vec![1], 1),
        ],
        "newest first, in the order played; what isn't on the drive left out and counted"
    );
    // Beside the sessions, under Browse.
    let all = FxHashMap::from_iter([
        (Category::Sets, g),
        (
            Category::History,
            groups(&lib, Category::History, &ids, &Problems::default(), None, &sets, &Collabs::default()),
        ),
    ]);
    let count = |t: &[Node]| t.iter().map(|n| format!("{} {}", n.name, n.count.unwrap_or(0))).collect::<Vec<_>>();
    let menu = tree(&lib, &NodeId::Browse, &all);
    let at = menu.iter().position(|n| n.id == NodeId::Category(Category::Sets)).unwrap();
    assert_eq!(count(&menu)[at..at + 2], ["Sets 3", "History 1"]);
    assert_eq!(
        count(&tree(&lib, &NodeId::Category(Category::Sets), &all)),
        ["2026-10-03 Friday at the Warehouse 2", "2026-10-03 1", "2026-09-12 Corsica Studios 1"]
    );
    // No store, or no sets in it: nothing to show.
    assert!(groups(&lib, Category::Sets, &ids, &Problems::default(), None, &[], &Collabs::default()).is_empty());
}

#[test]
fn the_sidebar_opens_on_the_menu_and_lists_one_level_at_a_time() {
    let lib = library();
    let ids = by_id(&lib);
    let all: FxHashMap<Category, Vec<Group>> = Category::ALL
        .iter()
        .map(|&c| (c, groups(&lib, c, &ids, &Problems::default(), None, &[], &Collabs::default())))
        .collect();
    let names = |t: &[Node]| t.iter().map(|n| n.name.clone()).collect::<Vec<_>>();
    let menu = tree(&lib, &NodeId::Browse, &all);
    assert_eq!(
        names(&menu),
        [
            "All tracks",
            "Playlists",
            "Artist",
            "Album",
            "Genre",
            "Key",
            "BPM",
            "Rating",
            "Colour",
            "Date added",
            "History"
        ],
        "a category with nothing in it is left out: Problems without a check, My Tags and Sets unread"
    );
    assert_eq!((menu[0].count, menu[1].count, menu[5].count), (Some(4), Some(1), Some(2)));
    assert!(menu[1..].iter().all(|n| n.folder) && !menu[0].folder);
    // A category not worked out yet is there, with no count.
    let some = FxHashMap::from_iter([(Category::Key, all[&Category::Key].clone())]);
    let t = tree(&lib, &NodeId::Browse, &some);
    assert_eq!(t.len(), 2 + Category::ALL.len());
    assert_eq!(t.iter().find(|n| n.id == NodeId::Category(Category::Genre)).unwrap().count, None);
    // A category lists its values; the playlists their top; a folder what's in it.
    let keys = tree(&lib, &NodeId::Category(Category::Key), &all);
    assert_eq!(names(&keys), ["3B  Db", "8A  Am"]);
    assert_eq!((keys[1].id.clone(), keys[1].count), (NodeId::Group(Category::Key, "8A".into()), Some(3)));
    let top = tree(&lib, &NodeId::Playlists, &all);
    assert_eq!((names(&top), top[0].folder, top[0].count), (vec!["Sets".to_string()], true, Some(1)));
    let sets = tree(&lib, &top[0].id, &all);
    assert_eq!((names(&sets), sets[0].count), (vec!["Friday".to_string()], Some(3)));
}

/// The menu counts the playlists as what enter lists there, folders and all, and leaves them
/// out when the drive has none.
#[test]
fn the_menu_counts_the_playlists_it_lists() {
    let list = |id, parent, folder| Playlist {
        id,
        parent_id: parent,
        name: format!("P{id}"),
        is_folder: folder,
        sort_order: 0,
        track_ids: Vec::new(),
    };
    let (sets, warmups) = (Some(1), Some(2));
    let playlists = vec![
        list(1, None, true),
        list(2, None, true),
        list(3, sets, false),
        list(4, sets, false),
        list(5, warmups, false),
        list(6, warmups, false),
        list(7, warmups, false),
    ];
    let lib = Library { playlists, ..library() };
    let none = FxHashMap::default();
    let row = |lib: &Library| tree(lib, &NodeId::Browse, &none).into_iter().find(|n| n.id == NodeId::Playlists);
    assert_eq!(row(&lib).and_then(|n| n.count), Some(2), "Sets and Warmups, not their 5 playlists");
    assert_eq!(tree(&lib, &NodeId::Playlists, &none).len(), 2);
    assert!(row(&Library { playlists: Vec::new(), ..library() }).is_none(), "no playlists, no row");
}

#[test]
fn each_list_is_one_level_down_and_esc_goes_back_up_to_the_menu() {
    let lib = library();
    let friday = NodeId::Playlist(2);
    assert_eq!(level_of(&lib, &friday), NodeId::Playlist(1), "in its folder");
    assert_eq!(level_of(&lib, &NodeId::Playlist(1)), NodeId::Playlists, "at the top of the tree");
    assert_eq!(level_of(&lib, &NodeId::Group(Category::Key, "8A".into())), NodeId::Category(Category::Key));
    for id in [NodeId::All, NodeId::Playlists, NodeId::Category(Category::Artist)] {
        assert_eq!(level_of(&lib, &id), NodeId::Browse, "{id:?}");
    }
    let mut at = NodeId::Playlist(1);
    let mut path = Vec::new();
    while let Some(next) = up(&lib, &at) {
        path.push(next.clone());
        at = next;
    }
    assert_eq!(path, [NodeId::Playlists, NodeId::Browse]);
    assert_eq!(up(&lib, &NodeId::Category(Category::Genre)), Some(NodeId::Browse));
    assert_eq!(menu_row(&friday), NodeId::Playlists);
    assert_eq!(menu_row(&NodeId::Group(Category::Artist, "x".into())), NodeId::Category(Category::Artist));
    assert_eq!(menu_row(&NodeId::All), NodeId::All);
}

#[test]
fn an_artists_name_is_found_where_a_track_credits_them() {
    let at =
        |text: &str, name: &str| credits_in(text, name).into_iter().map(|r| text[r].to_string()).collect::<Vec<_>>();
    assert_eq!(at("Afterglow (Mira Vale Remix)", "Mira Vale"), ["Mira Vale"]);
    assert_eq!(at("Kestrel x MIRA VALE", "Mira Vale"), ["MIRA VALE"]);
    assert_eq!(at("Ossian & Hale", "Ossian"), ["Ossian"]);
    assert!(at("Kestrelle", "Kestrel").is_empty(), "only whole words");
    assert!(at("Ossian", "").is_empty());
    assert_eq!(at("Björk & björk", "BJÖRK"), ["Björk", "björk"]);
    assert_eq!(at("İstanbul Dub", "i̇stanbul"), ["İstanbul"], "a letter that lowercases to two");
}

#[test]
fn sorting_by_rank_keeps_ties_in_list_order_both_ways() {
    let lib = library();
    let r = ranks(&lib, SortField::Key);
    let mut list = vec![3, 1, 2, 0];
    sort_list(&mut list, &r, false);
    assert_eq!(list, [2, 3, 1, 0], "3B before 8A; the three 8A tracks as they were");
    sort_list(&mut list, &r, true);
    assert_eq!(list, [3, 1, 0, 2]);
    let r = ranks(&lib, SortField::Artist);
    assert_eq!(r[1], r[2], "artists compare without case");
    let mut list = vec![1, 0, 2];
    sort_list(&mut list, &ranks(&lib, SortField::Bpm), true);
    assert_eq!(list, [1, 2, 0]);
}

#[test]
fn ranks_agree_with_the_library_sort() {
    let lib = library();
    for field in SORT_FIELDS {
        let mut refs: Vec<&Track> = lib.tracks.iter().collect();
        locallibrary::query::sort_tracks(&mut refs, &[SortKey { field, descending: false }]);
        let expected: Vec<u32> = refs.iter().map(|t| t.id).collect();
        let mut list: Vec<usize> = (0..lib.tracks.len()).collect();
        sort_list(&mut list, &ranks(&lib, field), false);
        let got: Vec<u32> = list.iter().map(|&i| lib.tracks[i].id).collect();
        assert_eq!(got, expected, "{field:?}");
    }
}

#[test]
fn sort_cycles_and_clicks() {
    let k = |field, descending| Some(SortKey { field, descending });
    assert_eq!(cycle(None), k(SortField::Title, false));
    assert_eq!(cycle(k(SortField::Key, true)), k(SortField::Rating, true), "ratings start highest first");
    assert_eq!(cycle(k(SortField::Plays, true)), None);
    assert_eq!(click(None, SortField::Bpm), k(SortField::Bpm, false));
    assert_eq!(click(k(SortField::Bpm, false), SortField::Bpm), k(SortField::Bpm, true));
    assert_eq!(click(k(SortField::Bpm, true), SortField::Bpm), None);
    assert_eq!(click(k(SortField::Title, false), SortField::Added), k(SortField::Added, true));
    assert_eq!(sort_spec(SortKey { field: SortField::Bpm, descending: true }), "-bpm");
    assert!(
        locallibrary::query::parse_sort(&sort_spec(SortKey { field: SortField::Added, descending: false })).is_ok()
    );
}

#[test]
fn searches_split_into_words_and_the_rest() {
    let words = |q: &str| Search::parse(q).words;
    assert_eq!(words("  Daft  PUNK "), [vec!["daft"], vec!["punk"]]);
    assert_eq!(words("\"daft  punk\" house|techno"), [vec!["daft punk"], vec!["house", "techno"]]);
    assert_eq!(words("a| \"\""), [vec!["a"]]);
    let s = Search::parse("re - edit -techno -5 artist:\"daft punk\" bpm:120-128 -genre:house");
    assert_eq!(s.words, [vec!["re"], vec!["-"], vec!["edit"], vec!["-5"]]);
    assert_eq!(s.not, [vec!["techno"]]);
    assert_eq!(s.rest, "artist:\"daft punk\" bpm:120-128 -genre:house", "as typed");
    assert!(s.matches("re-edit, -5 - edit") && !s.matches("re - edit -5 techno"));
    let mut t = tests::track(1, "Daft Punk", "Around the World");
    t.comment = "Peak".into();
    let hay = haystack(&t);
    assert!(hay.contains("peak") && hay.contains("/contents/1.mp3"));
    assert!(!hay.contains("punk around"), "fields stay apart");
}

/// Every column the library sorts by, not only the ones the sort key cycles through.
const EVERY_FIELD: [SortField; 15] = [
    SortField::Title,
    SortField::Artist,
    SortField::Album,
    SortField::Genre,
    SortField::Label,
    SortField::Key,
    SortField::Bpm,
    SortField::Rating,
    SortField::Color,
    SortField::Year,
    SortField::Plays,
    SortField::Added,
    SortField::Time,
    SortField::Bitrate,
    SortField::Path,
];

/// Sorted by any column (a sort remembered from before, say), the list comes out as the
/// library sorts it, and a playlist sorted on the drive by that column reads the same.
#[test]
fn every_column_sorts_as_the_library_does_and_on_the_drive() {
    let mut lib = library();
    for (i, t) in lib.tracks.iter_mut().enumerate() {
        t.label = ["Warp", "ostgut", "R&S", "Kompakt"][i].into();
        t.year = [1997, 2014, 2014, 1990][i];
        t.bitrate = [320, 256, 1411, 320][i];
        t.color = [None, Some(TrackColor::Red), Some(TrackColor::Pink), None][i];
    }
    let mut labels = FxHashSet::default();
    for field in EVERY_FIELD {
        let mut refs: Vec<&Track> = lib.tracks.iter().collect();
        locallibrary::query::sort_tracks(&mut refs, &[SortKey { field, descending: false }]);
        let expected: Vec<u32> = refs.iter().map(|t| t.id).collect();
        let mut list: Vec<usize> = (0..lib.tracks.len()).collect();
        sort_list(&mut list, &ranks(&lib, field), false);
        let got: Vec<u32> = list.iter().map(|&i| lib.tracks[i].id).collect();
        assert_eq!(got, expected, "{field:?}");
        for descending in [false, true] {
            let k = SortKey { field, descending };
            assert_eq!(locallibrary::query::parse_sort(&sort_spec(k)).unwrap(), [k]);
        }
        assert!(labels.insert(sort_label(field)), "{field:?} is named like another column");
    }
}

/// A corrupt database whose folders hold each other: the sidebar lists them at the top, esc
/// comes out of them, and the playlists' paths still come out, rather than going round forever.
#[test]
fn a_tree_that_loops_still_lists() {
    let folder = |id, parent| Playlist {
        id,
        parent_id: parent,
        name: format!("F{id}"),
        is_folder: true,
        sort_order: 0,
        track_ids: Vec::new(),
    };
    let lib = Library { playlists: vec![folder(1, None), folder(2, Some(1)), folder(1, Some(2))], ..library() };
    let none = FxHashMap::default();
    assert_eq!(tree(&lib, &NodeId::Playlists, &none).len(), 2, "each row with the id 1, as the first has it");
    assert_eq!(tree(&lib, &NodeId::Playlist(1), &none).len(), 1, "with the one inside it");
    let looped = Library { playlists: vec![folder(1, Some(2)), folder(2, Some(1))], ..library() };
    assert_eq!(tree(&looped, &NodeId::Playlists, &none).len(), 2, "folders in a loop are at the top");
    assert_eq!(up(&looped, &NodeId::Playlist(1)), Some(NodeId::Playlists), "and esc comes out");
    let paths = playlist_paths(&looped);
    assert!(paths[&1].starts_with("F") && paths[&1].ends_with("F1"), "{}", paths[&1]);
}

/// Playlists and folders, each under any folder (or none: some under folders that aren't
/// there, or in a loop, as a damaged database has them), in any order on the drive.
#[hegel::test_helper]
fn any_playlists(tc: &hegel::TestCase) -> Vec<Playlist> {
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<u32>().max_value(12));
    (1..=n)
        .map(|id| Playlist {
            id,
            parent_id: tc.draw(gs::optional(gs::integers::<u32>().max_value(n + 1))),
            name: format!("P{id}"),
            is_folder: tc.draw(gs::booleans()),
            sort_order: tc.draw(gs::integers::<u32>().max_value(3)),
            track_ids: vec![1; tc.draw(gs::integers::<usize>().max_value(2))],
        })
        .collect()
}

/// Each playlist is listed once, in the list `level_of` says it's in, in the library's order
/// there; esc from any folder comes back to the menu, through the folders above it; and each path
/// is the library's.
#[hegel::test(test_cases = 300)]
fn prop_the_playlists_list_one_level_at_a_time(tc: hegel::TestCase) {
    let lib = Library { playlists: any_playlists(&tc), ..library() };
    let none = FxHashMap::default();
    let mut seen: Vec<u32> = Vec::new();
    let folders = lib.playlists.iter().filter(|p| p.is_folder).map(|p| NodeId::Playlist(p.id));
    for level in std::iter::once(NodeId::Playlists).chain(folders) {
        let t = tree(&lib, &level, &none);
        let ids: Vec<u32> = (t.iter())
            .map(|n| match n.id {
                NodeId::Playlist(id) => id,
                _ => panic!("{:?} among the playlists", n.id),
            })
            .collect();
        for &id in &ids {
            assert_eq!(level_of(&lib, &NodeId::Playlist(id)), level, "{id}");
        }
        let order: Vec<(u32, u32)> = (ids.iter()).map(|&id| (lib.playlist(id).unwrap().sort_order, id)).collect();
        assert!(order.is_sorted(), "{order:?}");
        seen.extend(ids);
        // Back up: the folders above, then the playlists, then the menu.
        let mut at = level.clone();
        let mut steps = 0;
        while let Some(next) = up(&lib, &at) {
            at = next;
            steps += 1;
            assert!(steps <= lib.playlists.len() + 2, "esc from {level:?} goes round");
        }
        assert_eq!(at, NodeId::Browse);
    }
    let every: Vec<u32> = lib.playlists.iter().map(|p| p.id).collect();
    seen.sort();
    assert_eq!(seen, every, "each playlist listed once");
    let paths = playlist_paths(&lib);
    for p in &lib.playlists {
        if lib.playlist_names(p.id).len() <= 32 {
            assert_eq!(paths[&p.id], lib.playlist_path(p.id), "playlist {}", p.id);
        }
    }
}

/// Sorting a list by rank orders it by rank, either way, ties kept in the list's order; the
/// sort key cycles through every column and back to the list's order; and clicking a column
/// sorts by it, then the other way, then not.
#[hegel::test(test_cases = 300)]
fn prop_sorting_orders_by_rank_and_keeps_ties(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let ranks: Vec<u32> = tc.draw(gs::vecs(gs::integers::<u32>().max_value(4)).max_size(12));
    let mut list: Vec<usize> = (0..ranks.len()).collect();
    list.reverse();
    list.rotate_left(tc.draw(gs::integers::<usize>().max_value(ranks.len())).min(ranks.len()));
    let descending = tc.draw(gs::booleans());
    let mut sorted = list.clone();
    sort_list(&mut sorted, &ranks, descending);
    let place = |v: &[usize], i: usize| v.iter().position(|&x| x == i).unwrap();
    for w in sorted.windows(2) {
        let (a, b) = (ranks[w[0]], ranks[w[1]]);
        assert!(if descending { a >= b } else { a <= b }, "{sorted:?} by {ranks:?}");
        if a == b {
            assert!(place(&list, w[0]) < place(&list, w[1]), "a tie out of the list's order");
        }
    }
    let mut seen = Vec::new();
    let mut k = cycle(None);
    while let Some(key) = k {
        assert_eq!(key.descending, first_descending(key.field));
        seen.push(key.field);
        k = cycle(k);
    }
    assert_eq!(seen, SORT_FIELDS);
    let field = tc.draw(gs::sampled_from(&SORT_FIELDS[..]));
    let first = click(cycle(None).filter(|k| k.field != field), field);
    assert_eq!(first.map(|k| (k.field, k.descending)), Some((field, first_descending(field))));
    let second = click(first, field);
    assert_eq!(second.map(|k| (k.field, k.descending)), Some((field, !first_descending(field))));
    assert_eq!(click(second, field), None);
}

/// What a category groups a track by, as a person reads the column: `None` for a track it
/// can't place (it goes in the category's last group, of none).
fn value_of(c: Category, t: &Track) -> Option<String> {
    let text = |s: &str| Some(normalize(s)).filter(|s| !s.is_empty());
    match c {
        Category::Artist => text(&t.artist),
        Category::Album => text(&t.album),
        Category::Genre => text(&t.genre),
        Category::Key => Camelot::parse(&t.key).map(Camelot::code),
        Category::Bpm => (t.bpm > 0.0).then(|| format!("{}", (t.bpm / 5.0).floor())),
        Category::Rating => (t.rating > 0).then(|| t.rating.min(5).to_string()),
        Category::Colour => t.color.map(|c| colour_name(c).to_string()),
        Category::Added => {
            let m = t.date_added.get(..7)?;
            let ok = m.chars().enumerate().all(|(i, c)| if i == 4 { c == '-' } else { c.is_ascii_digit() });
            ok.then(|| m.to_string())
        }
        _ => unreachable!(),
    }
}

/// Every category of values (artist, album, genre, key, BPM band, rating, colour, month added)
/// puts each track in exactly one group: with the tracks of its value, in library order, those
/// of none last; groups come in the category's order, each named for its value.
#[hegel::test(test_cases = 300)]
fn prop_every_track_is_grouped_under_its_value(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let lib = Library { tracks: super::super::app::testing::any_tracks(&tc, 10), ..Default::default() };
    let n = lib.tracks.len();
    let c = tc.draw(gs::sampled_from(&Category::ALL[..8]));
    let gs = groups(&lib, c, &by_id(&lib), &Problems::default(), None, &[], &Collabs::default());
    let mut seen: Vec<usize> = gs.iter().flat_map(|g| g.tracks.clone()).collect();
    seen.sort_unstable();
    assert_eq!(seen, (0..n).collect::<Vec<_>>(), "{c:?}: each track once");
    let none = gs.last().filter(|g| g.tracks.iter().all(|&i| value_of(c, &lib.tracks[i]).is_none()));
    let valued = &gs[..gs.len() - none.map_or(0, |_| 1)];
    for g in &gs {
        assert!(g.tracks.is_sorted() && !g.tracks.is_empty() && g.left_out == 0, "{c:?} {g:?}");
    }
    let mut values = Vec::new();
    for g in valued {
        let v = value_of(c, &lib.tracks[g.tracks[0]]);
        assert!(v.is_some(), "{c:?}: {:?} holds a track of no value", g.label);
        assert!(g.tracks.iter().all(|&i| value_of(c, &lib.tracks[i]) == v), "{c:?}: {g:?} mixes values");
        values.push(v);
        let t = &lib.tracks[g.tracks[0]];
        match c {
            Category::Rating => assert_eq!(g.label, stars(t.rating)),
            Category::Colour => assert!(g.label.eq_ignore_ascii_case(colour_name(t.color.unwrap()))),
            Category::Bpm => {
                let lo: f64 = g.key.parse().unwrap();
                assert!(g.tracks.iter().all(|&i| (lo..lo + 5.0).contains(&lib.tracks[i].bpm)), "{g:?}");
            }
            Category::Key => assert!(g.label.starts_with(&g.key)),
            Category::Added => assert_eq!(g.label, g.key),
            _ => assert_eq!(normalize(&g.label), g.key, "named as first spelled"),
        }
    }
    let unique: FxHashSet<_> = values.iter().collect();
    assert_eq!(unique.len(), values.len(), "{c:?}: a value split over groups");
    let keys: Vec<&str> = valued.iter().map(|g| g.key.as_str()).collect();
    let ordered = keys.windows(2).all(|w| match c {
        Category::Rating | Category::Added => w[0] > w[1],
        Category::Bpm => w[0].parse::<u32>().unwrap() < w[1].parse::<u32>().unwrap(),
        Category::Colour => w[0].parse::<u8>().unwrap() < w[1].parse::<u8>().unwrap(),
        Category::Key => harmony::key_order(w[0]) < harmony::key_order(w[1]),
        _ => w[0] < w[1],
    });
    assert!(ordered, "{c:?} out of order: {keys:?}");
    // With nothing to group, a value-less track still shows, under its category's none.
    if let Some(g) = none {
        assert!(!g.label.is_empty() && g.key.is_empty(), "{g:?}");
    }
}

/// My Tags, the store's sets, the sessions players recorded and the problems found each list
/// what they hold: a tag's tracks are those tagged with it, a set's those of its entries on the
/// drive (the rest counted as left out), newest set first; a session its tracks on the drive in
/// play order; missing files and copies of a recording under Problems.
#[hegel::test(test_cases = 200)]
fn prop_the_other_categories_list_what_they_hold(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::sets::Set;
    let tracks = super::super::app::testing::any_tracks(&tc, 8);
    let n = tracks.len() as u32;
    let id = || gs::integers::<u32>().max_value(n + 2);
    let history: Vec<Playlist> = (0..tc.draw(gs::integers::<u32>().max_value(3)))
        .map(|h| Playlist {
            id: 90 + h,
            parent_id: None,
            name: format!("HISTORY {h:03}"),
            is_folder: tc.draw(gs::booleans()),
            sort_order: 0,
            track_ids: tc.draw(gs::vecs(id()).max_size(5)),
        })
        .collect();
    let lib = Library { tracks, history, ..Default::default() };
    let ids = by_id(&lib);

    const TAGS: [&str; 3] = ["Genre/House", "Mood/Dark", "Genre/Acid"];
    let mut tags = locallibrary::tags::TagsByTrack::default();
    for t in &lib.tracks {
        let mine: Vec<String> = tc.draw(gs::subsequences(&TAGS[..])).iter().map(|s| s.to_string()).collect();
        tags.by_id.insert(t.id, mine);
    }
    let read = tc.draw(gs::booleans());
    let g = groups(&lib, Category::MyTags, &ids, &Problems::default(), read.then_some(&tags), &[], &Collabs::default());
    let want: Vec<(String, Vec<usize>)> = (TAGS.iter().copied().collect::<std::collections::BTreeSet<_>>().into_iter())
        .filter(|_| read)
        .map(|tag| {
            let has = |t: &Track| tags.of(t).iter().any(|x| x == tag);
            (tag.to_string(), (0..lib.tracks.len()).filter(|&i| has(&lib.tracks[i])).collect::<Vec<_>>())
        })
        .filter(|(_, v)| !v.is_empty())
        .collect();
    assert_eq!(g.iter().map(|g| (g.key.clone(), g.tracks.clone())).collect::<Vec<_>>(), want);
    assert!(g.iter().all(|g| g.label == g.key.replace('/', " › ")));

    let sets: Vec<Set> = (0..tc.draw(gs::integers::<usize>().max_value(3)))
        .map(|s| {
            let entries = (0..tc.draw(gs::integers::<usize>().max_value(4)))
                .map(|_| match tc.draw(gs::integers::<usize>().max_value(lib.tracks.len() + 1)) {
                    i if i < lib.tracks.len() => SetEntry::from_track(&lib.tracks[i], EntryOrigin::Session, None),
                    i if i == lib.tracks.len() => SetEntry::added("Someone - Something"),
                    _ => SetEntry { file: Some("/Contents/elsewhere.mp3".into()), ..SetEntry::added("Elsewhere") },
                })
                .collect();
            let date = tc.draw(gs::sampled_from(&["2026-10-03", "2026-09-12"][..]));
            let title = tc.draw(gs::booleans()).then_some("Friday");
            let mut s = set(&format!("set{s}"), date, title, None, entries);
            s.created_at +=
                chrono::Duration::seconds(s.id.len() as i64 * tc.draw(gs::integers::<i64>().min_value(0).max_value(9)));
            s
        })
        .collect();
    let g = groups(&lib, Category::Sets, &ids, &Problems::default(), None, &sets, &Collabs::default());
    assert_eq!(g.len(), sets.len());
    for w in g.windows(2) {
        let find = |key: &str| sets.iter().find(|s| s.id == key).unwrap();
        assert_ne!(Set::newest_first(find(&w[0].key), find(&w[1].key)), std::cmp::Ordering::Greater, "newest first");
    }
    for grp in &g {
        let s = sets.iter().find(|s| s.id == grp.key).unwrap();
        let on_drive: Vec<usize> = (s.tracks.iter())
            .filter_map(|e| lib.tracks.iter().position(|t| Some(&t.file_path) == e.file.as_ref()))
            .collect();
        assert_eq!((&grp.tracks, grp.left_out), (&on_drive, s.tracks.len() - on_drive.len()), "{grp:?}");
        assert!(grp.label.starts_with(&s.date.to_string()) && grp.label.ends_with(s.name().unwrap_or("")));
    }

    let g = groups(&lib, Category::History, &ids, &Problems::default(), None, &[], &Collabs::default());
    let lists: Vec<&Playlist> = lib.history.iter().filter(|h| !h.is_folder).collect();
    assert_eq!(g.len(), lists.len());
    for (grp, h) in g.iter().zip(lists) {
        let played: Vec<usize> = h.track_ids.iter().filter_map(|id| ids.get(id).copied()).collect();
        assert_eq!((&grp.label, &grp.tracks), (&h.name, &played));
    }

    let (copy_of, copies) = duplicates(&lib);
    let len = lib.tracks.len();
    let missing = tc.draw(gs::optional(gs::vecs(gs::booleans()).min_size(len).max_size(len)));
    let problems = Problems { missing, copy_of, copies };
    let g = groups(&lib, Category::Problems, &ids, &problems, None, &[], &Collabs::default());
    let of = |key: &str| g.iter().find(|g| g.key == key).map(|g| g.tracks.clone()).unwrap_or_default();
    let gone: Vec<usize> = (0..lib.tracks.len()).filter(|&i| problems.is_missing(i)).collect();
    assert_eq!(of("missing"), gone);
    let same = |i: usize, j: usize| {
        let (a, b) = (&lib.tracks[i], &lib.tracks[j]);
        i != j
            && a.fingerprint_key() == b.fingerprint_key()
            && !(a.artist.trim().is_empty() && a.title.trim().is_empty())
    };
    let copied: Vec<usize> = (0..lib.tracks.len()).filter(|&i| (0..lib.tracks.len()).any(|j| same(i, j))).collect();
    assert_eq!(of("duplicates"), copied);
    for &i in &copied {
        assert!(problems.others(i).all(|j| same(i, j)) && problems.others(i).next().is_some());
    }
}

/// The menu lists All tracks, the playlists, and each category that has values, named and
/// counted; a category lists its values, counted by their tracks.
#[hegel::test(test_cases = 200)]
fn prop_the_menu_lists_its_categories_and_each_its_values(tc: hegel::TestCase) {
    let lib = Library { tracks: super::super::app::testing::any_tracks(&tc, 6), ..library() };
    let ids = by_id(&lib);
    let all: FxHashMap<Category, Vec<Group>> = Category::ALL
        .iter()
        .map(|&c| (c, groups(&lib, c, &ids, &Problems::default(), None, &[], &Collabs::default())))
        .collect();
    let top = tree(&lib, &NodeId::Playlists, &all).len();
    let mut want = vec![("All tracks".to_string(), Some(lib.tracks.len())), ("Playlists".to_string(), Some(top))];
    for c in Category::ALL {
        let Some(gs) = all.get(&c).filter(|g| !g.is_empty()) else { continue };
        want.push((c.name().to_string(), Some(gs.len())));
        let values = tree(&lib, &NodeId::Category(c), &all);
        let got: Vec<(NodeId, String, Option<usize>, bool)> =
            values.iter().map(|n| (n.id.clone(), n.name.clone(), n.count, n.folder)).collect();
        let each = gs.iter().map(|g| (NodeId::Group(c, g.key.clone()), g.label.clone(), Some(g.tracks.len()), false));
        assert_eq!(got, each.collect::<Vec<_>>());
    }
    let menu = tree(&lib, &NodeId::Browse, &all);
    let got: Vec<(String, Option<usize>)> = menu.iter().map(|n| (n.name.clone(), n.count)).collect();
    assert_eq!(got, want);
    let names: FxHashSet<&str> = Category::ALL.iter().map(|c| c.name()).collect();
    assert_eq!(names.len(), Category::ALL.len(), "each category has a name of its own");
}

/// Sorted by any column, either way, any tracks come out as the library sorts them (so a
/// playlist sorted on the drive by it reads the same), and the sort as the drive's tools spell it
/// reads back as itself.
#[hegel::test(test_cases = 300)]
fn prop_any_tracks_sort_as_the_library_does(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let lib = Library { tracks: super::super::app::testing::any_tracks(&tc, 10), ..Default::default() };
    let field = tc.draw(gs::sampled_from(&EVERY_FIELD[..]));
    let k = SortKey { field, descending: tc.draw(gs::booleans()) };
    let mut refs: Vec<&Track> = lib.tracks.iter().collect();
    locallibrary::query::sort_tracks(&mut refs, &[k]);
    let mut list: Vec<usize> = (0..lib.tracks.len()).collect();
    sort_list(&mut list, &ranks(&lib, field), k.descending);
    let got: Vec<u32> = list.iter().map(|&i| lib.tracks[i].id).collect();
    assert_eq!(got, refs.iter().map(|t| t.id).collect::<Vec<_>>(), "{k:?}");
    assert_eq!(locallibrary::query::parse_sort(&sort_spec(k)).unwrap(), [k]);
    assert!(!sort_label(field).is_empty());
}

/// A word in quotes is the word; words in quotes together are one, spaces and all.
#[hegel::test(test_cases = 200)]
fn prop_quotes_hold_words_together(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let words: Vec<&str> =
        tc.draw(gs::vecs(gs::sampled_from(&["daft", "PUNK", "re-edit", "8a", "x|y"][..])).min_size(1).max_size(3));
    for w in &words {
        assert_eq!(Search::parse(&format!("\"{w}\"")), Search::parse(w), "{w}");
    }
    let phrase = words.join(" ");
    let s = Search::parse(&format!("\"{phrase}\""));
    let alternatives: Vec<String> = normalize(&phrase).split('|').map(String::from).collect();
    assert_eq!((s.words, s.not, s.rest), (vec![alternatives], Vec::<Vec<String>>::new(), String::new()));
}

/// Folders nested as deep as a database can hold (a corrupt one, nesting without end) each
/// list the one inside them, and esc from the deepest comes back out through every one.
#[hegel::test(test_cases = 50)]
fn prop_folders_nest_any_depth_one_level_at_a_time(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<u32>().min_value(1).max_value(45));
    let playlists: Vec<Playlist> = (1..=n)
        .map(|id| Playlist {
            id,
            parent_id: (id > 1).then(|| id - 1),
            name: format!("F{id}"),
            is_folder: true,
            sort_order: 0,
            track_ids: Vec::new(),
        })
        .collect();
    let lib = Library { playlists, ..library() };
    for id in 1..n {
        let t = tree(&lib, &NodeId::Playlist(id), &FxHashMap::default());
        assert_eq!(t.iter().map(|n| n.id.clone()).collect::<Vec<_>>(), [NodeId::Playlist(id + 1)]);
    }
    let mut at = NodeId::Playlist(n);
    let mut out = 0;
    while let Some(next) = up(&lib, &at) {
        at = next;
        out += 1;
    }
    assert_eq!(out, n as usize + 1, "each folder, the playlists, then the menu");
}
