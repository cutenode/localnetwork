use super::*;

#[test]
fn paths_split_at_the_first_slash() {
    assert_eq!(split_path("Genre/Deep House").unwrap(), ("Genre", Some("Deep House")));
    assert_eq!(split_path(" Genre / Drum/Bass ").unwrap(), ("Genre", Some("Drum/Bass")));
    assert_eq!(split_path("Situation").unwrap(), ("Situation", None));
    assert!(split_path("/Deep").is_err());
    assert!(split_path("Genre/").is_err());
}

#[test]
fn names_match_exactly_then_ignoring_case() {
    let names = ["Deep", "deep", "House"];
    assert_eq!(find_named(&names, |n| n, "deep"), Some(&"deep"));
    assert_eq!(find_named(&names, |n| n, "DEEP"), None, "ambiguous");
    assert_eq!(find_named(&names, |n| n, "house"), Some(&"House"));
}

// ---------------------------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------------------------

use crate::model::Track;
use hegel::TestCase;
use hegel::generators as gs;

/// Six tracks, ids 1 to 6, as both databases list them.
fn six_tracks() -> Library {
    let tracks = (1..=6)
        .map(|id| Track {
            id,
            title: format!("Track {id}"),
            file_path: format!("/Contents/Artist/Album/Track {id}.mp3"),
            ..Default::default()
        })
        .collect();
    Library { tracks, ..Default::default() }
}

/// A OneLibrary database listing `library`'s tracks with their ids. Making one derives a key,
/// which takes a while: it's made once, and opened afresh (its key remembered) each time.
fn onelibrary_of(library: &Library) -> OneLibrary {
    static BYTES: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
    let bytes = BYTES.get_or_init(|| {
        let (one, ids) = onelibrary_listing(library);
        assert!(ids.iter().eq(library.tracks.iter().map(|t| &t.id)));
        one.to_encrypted().unwrap()
    });
    OneLibrary::from_encrypted(bytes, None).unwrap()
}

/// A new OneLibrary database listing `library`'s tracks, and their ids in it, in order.
fn onelibrary_listing(library: &Library) -> (OneLibrary, Vec<u32>) {
    let mut one = OneLibrary::create().unwrap();
    let defaults = one.content_defaults().unwrap();
    let ids = (library.tracks.iter())
        .map(|t| {
            let rec = loclib_rekordbox_db::onelibrary::ContentRecord::from_track(t, false, &defaults);
            one.add_track(&rec, &t.file_path, "", None).unwrap()
        })
        .collect();
    (one, ids)
}

/// A drive at `root` holding rekordcrate's demo export (its analysis files too) and a OneLibrary
/// of the same tracks, with the My Tag Venue/Booth on its first track in exportExt.pdb and on its
/// second in OneLibrary, so each database tags a track the other doesn't. Its library, with
/// export.pdb's ids.
pub(crate) fn tagged_drive(root: &Path) -> Library {
    let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rekordcrate/demo_tracks");
    let file = |key: &str| std::fs::read(paths::to_fs(&demo, key)).unwrap();
    for e in walkdir::WalkDir::new(&demo).into_iter().map(Result::unwrap).filter(|e| e.file_type().is_file()) {
        let to = root.join(e.path().strip_prefix(&demo).unwrap());
        std::fs::create_dir_all(to.parent().unwrap()).unwrap();
        std::fs::copy(e.path(), to).unwrap();
    }
    let library = pdb::read_library(&paths::to_fs(&demo, paths::EXPORT_PDB)).unwrap();
    let (mut one, plus_ids) = onelibrary_listing(&library);
    let key = |i: usize| paths::file_key(&library.tracks[i].file_path);
    let booth = |track| {
        [
            Op::AddCategory { id: 900, name: "Venue".into() },
            Op::AddTag { category: 900, id: 901, name: "Booth".into() },
            Op::Link { tag: 901, tracks: vec![track] },
        ]
    };
    let ext = edit_ext(file(paths::EXPORT_EXT_PDB), &booth((library.tracks[0].id, key(0)))).unwrap();
    edit_plus(&mut one, &booth((plus_ids[1], key(1)))).unwrap();
    let plus = paths::to_fs(root, paths::LIBRARY_PLUS_DB);
    std::fs::create_dir_all(plus.parent().unwrap()).unwrap();
    std::fs::write(plus, one.to_encrypted().unwrap()).unwrap();
    std::fs::write(paths::to_fs(root, paths::EXPORT_EXT_PDB), ext).unwrap();
    library
}

/// A snapshot of a drive reads the My Tags the drive does, from both its databases, by the same
/// track ids.
#[test]
fn a_snapshots_my_tags_are_the_drives() {
    let (vault, drive) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let vault = Vault::open_or_init(vault.path()).unwrap();
    let library = tagged_drive(drive.path());
    let mut device = Device::open(drive.path()).unwrap();
    let on_drive = by_track(&device).unwrap();
    let pulled = crate::sync::pull(&vault, &mut device, &Default::default(), &Ctx::silent()).unwrap();
    let snapshot = vault.load_snapshot(&pulled.snapshot.unwrap().id).unwrap();

    let in_snapshot = by_track_in_snapshot(&vault, &snapshot).unwrap();

    assert_eq!(in_snapshot, on_drive);
    let booth = ["Venue/Booth".to_string()];
    assert_eq!([in_snapshot.of(&library.tracks[0]), in_snapshot.of(&library.tracks[1])], [booth.as_slice(); 2]);
}

/// A snapshot without export.pdb has its OneLibrary's tags. An unreadable OneLibrary is left out
/// beside export.pdb, as a drive's is, and without it can't be read at all.
#[test]
fn a_snapshots_onelibrary_counts_alone_and_an_unreadable_one_only_beside_export_pdb() {
    let (vault, drive) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let vault = Vault::open_or_init(vault.path()).unwrap();
    let library = tagged_drive(drive.path());
    let read = |key: &str| std::fs::read(paths::to_fs(drive.path(), key)).unwrap();
    let home = vault.create_export("Home").unwrap().id;
    let booth = vec!["Venue/Booth".to_string()];

    let alone = snapshot_of(&vault, home, &[(paths::LIBRARY_PLUS_DB, read(paths::LIBRARY_PLUS_DB))]);
    let tags = by_track_in_snapshot(&vault, &alone).unwrap();
    assert_eq!(tags.by_id.values().collect::<Vec<_>>(), [&booth], "{tags:?}");

    let unreadable = b"not a database".to_vec();
    let beside = snapshot_of(
        &vault,
        home,
        &[
            (paths::EXPORT_PDB, read(paths::EXPORT_PDB)),
            (paths::EXPORT_EXT_PDB, read(paths::EXPORT_EXT_PDB)),
            (paths::LIBRARY_PLUS_DB, unreadable.clone()),
        ],
    );
    let tags = by_track_in_snapshot(&vault, &beside).unwrap();
    assert_eq!([tags.of(&library.tracks[0]), tags.of(&library.tracks[1])], [booth.as_slice(), &[]]);

    let alone = snapshot_of(&vault, home, &[(paths::LIBRARY_PLUS_DB, unreadable)]);
    assert!(by_track_in_snapshot(&vault, &alone).is_err());
}

/// A snapshot in `vault` of `library`, holding just `files` (each key and its bytes).
fn snapshot_of(vault: &Vault, library: uuid::Uuid, files: &[(&str, Vec<u8>)]) -> Snapshot {
    let files = files
        .iter()
        .map(|(key, bytes)| crate::tree::FileEntry {
            path: (*key).into(),
            size: bytes.len() as u64,
            mtime: 0,
            class: paths::classify(key).unwrap(),
            hash: Some(vault.import_bytes(bytes).unwrap()),
        })
        .collect();
    vault
        .save_snapshot(Snapshot {
            id: crate::hash::Hash::of(b""),
            export_id: library,
            parents: vec![],
            created: loclib_model::timestamp::now(),
            message: None,
            source: None,
            fingerprint: crate::hash::Hash::of(b""),
            summary: Default::default(),
            lineage: vec![],
            files,
            min_reader: crate::vault::MANIFEST_READER,
        })
        .unwrap()
}

/// What a database must refuse `op` for, as the model has it: an id it has no row for, or, to
/// add, one it uses already; exportExt.pdb also refuses an id outside its 32 bits.
fn refused(tree: &Tree, op: &Op, source: Source) -> bool {
    let category = |id: &i64| tree.categories.iter().any(|c| c.id == *id);
    let tag = |id: &i64| tree.categories.iter().flat_map(|c| &c.tags).any(|t| t.id == *id);
    let storable = |id: &i64| source == Source::OneLibrary || Ids::fits(source, *id);
    let new = |id: &i64| !tree.ids.contains(id) && storable(id);
    match op {
        Op::AddCategory { id, .. } => !new(id),
        Op::AddTag { category: c, id, .. } => !new(id) || !category(c),
        Op::Rename { id, .. } | Op::Remove { id } => !category(id) && !tag(id),
        Op::Link { tag: t, .. } => !tag(t),
        Op::Unlink { tag: t, .. } => source == Source::ExportExt && u32::try_from(*t).is_err(),
    }
}

/// An op on the ids `trees` use, or on ids neither does (a new one, one past exportExt.pdb's 32
/// bits), with the tracks of `keys`.
#[hegel::test_helper]
fn draw_op(tc: &TestCase, trees: [&Tree; 2], keys: &[String]) -> Op {
    let used: Vec<i64> = trees.iter().flat_map(|t| t.ids.iter().copied()).collect();
    let tags: Vec<i64> = trees.iter().flat_map(|t| t.categories.iter().flat_map(|c| &c.tags)).map(|t| t.id).collect();
    let categories: Vec<i64> = trees.iter().flat_map(|t| &t.categories).map(|c| c.id).collect();
    let id = |tc: &TestCase, known: &[i64]| -> i64 {
        match tc.draw(gs::integers::<u8>().max_value(5)) {
            0..=2 if !known.is_empty() => tc.draw(gs::sampled_from(known.to_vec())),
            // Not 0: OneLibrary takes it, but its categories hang off parent 0, so removing a
            // category 0 would remove them all. Planning never makes one (see `Ids::fits`).
            3 => tc.draw(gs::sampled_from(vec![i64::from(u32::MAX) + 1, i64::MAX])),
            _ => tc.draw(gs::integers::<i64>().min_value(1).max_value(400)),
        }
    };
    let name = |tc: &TestCase| tc.draw(gs::sampled_from(vec!["Deep", "deep", "Peak Time", "Ünï", "x"])).to_string();
    let tracks = |tc: &TestCase| -> Vec<(u32, String)> {
        let picked: Vec<usize> =
            tc.draw(gs::vecs(gs::integers::<usize>().max_value(keys.len() - 1)).min_size(1).max_size(3));
        let picked: BTreeSet<usize> = picked.into_iter().collect();
        picked.into_iter().map(|i| (i as u32 + 1, keys[i].clone())).collect()
    };
    match tc.draw(gs::integers::<u8>().max_value(5)) {
        0 => Op::AddCategory { id: id(tc, &used), name: name(tc) },
        1 => Op::AddTag { category: id(tc, &categories), id: id(tc, &used), name: name(tc) },
        2 => Op::Rename { id: id(tc, &used), name: name(tc) },
        3 => Op::Remove { id: id(tc, &used) },
        4 => Op::Link { tag: id(tc, &tags), tracks: tracks(tc) },
        _ => Op::Unlink { tag: id(tc, &tags), tracks: tracks(tc) },
    }
}

/// [`Tree::apply`] is what verifying an edit relies on: whatever ops exportExt.pdb's editor and
/// OneLibrary take, each database reads back as the tree they're applied to, and an op the model
/// says names a row that isn't there (or an id taken or too large) is refused, the tree left as
/// it was. Removing every category then leaves only the rows that belonged nowhere.
#[hegel::test(test_cases = 30)]
fn prop_the_tree_model_is_what_both_databases_read_back(tc: TestCase) {
    let library = six_tracks();
    let keys: Vec<String> = library.tracks.iter().map(|t| paths::file_key(&t.file_path)).collect();
    let fixture = concat!(env!("CARGO_MANIFEST_DIR"), "/../../vendor/rekordbox-pdb/tests/data/one-song-exportExt.pdb");
    let path = Path::new(paths::EXPORT_EXT_PDB);
    let mut ext = std::fs::read(fixture).unwrap();
    let mut ext_model = ext_tree(&parse_ext(ext.clone(), path).unwrap(), &library);
    let mut one = onelibrary_of(&library);
    let mut plus_model = plus_tree(&one, &library).unwrap();
    for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(12)) {
        let op = draw_op(&tc, [&ext_model, &plus_model], &keys);
        tc.note(&format!("{op:?}"));

        let edited = edit_ext(ext.clone(), std::slice::from_ref(&op));
        let mut unchanged = ext_model.clone();
        unchanged.apply(&op);
        match (edited, refused(&ext_model, &op, Source::ExportExt)) {
            (Ok(bytes), false) => {
                ext = bytes;
                ext_model.apply(&op);
            }
            (Err(e), true) => assert!(
                matches!(op, Op::AddCategory { .. } | Op::AddTag { .. }) || unchanged == ext_model,
                "exportExt.pdb refused {op:?} ({e}), but the model changed"
            ),
            (r, _) => panic!("exportExt.pdb: {op:?} gave {:?}", r.map(|_| ())),
        }
        assert_eq!(ext_tree(&parse_ext(ext.clone(), path).unwrap(), &library), ext_model, "exportExt.pdb after {op:?}");

        let mut unchanged = plus_model.clone();
        unchanged.apply(&op);
        match (edit_plus(&mut one, std::slice::from_ref(&op)), refused(&plus_model, &op, Source::OneLibrary)) {
            (Ok(()), false) => plus_model.apply(&op),
            (Err(e), true) => assert!(
                matches!(op, Op::AddCategory { .. } | Op::AddTag { .. }) || unchanged == plus_model,
                "exportLibrary.db refused {op:?} ({e}), but the model changed"
            ),
            (r, _) => panic!("exportLibrary.db: {op:?} gave {r:?}"),
        }
        assert_eq!(plus_tree(&one, &library).unwrap(), plus_model, "exportLibrary.db after {op:?}");
    }
    // Every category removed, with its tags and their links: only rows that belong nowhere stay.
    for id in ext_model.categories.iter().map(|c| c.id).collect::<Vec<_>>() {
        ext = edit_ext(ext, &[Op::Remove { id }]).unwrap();
        ext_model.apply(&Op::Remove { id });
    }
    let read = ext_tree(&parse_ext(ext, path).unwrap(), &library);
    assert_eq!(read, ext_model, "exportExt.pdb with every category removed");
    assert!(read.categories.is_empty() && read.ids.len() == read.strays, "{read:?}");
    for id in plus_model.categories.iter().map(|c| c.id).collect::<Vec<_>>() {
        edit_plus(&mut one, &[Op::Remove { id }]).unwrap();
        plus_model.apply(&Op::Remove { id });
    }
    let read = plus_tree(&one, &library).unwrap();
    assert_eq!(read, plus_model, "exportLibrary.db with every category removed");
    assert!(read.categories.is_empty() && read.ids.len() == read.strays, "{read:?}");
}

/// A database's tree drawn for picking ids: some of `names` as categories (in drawn case), each
/// with tags of `names` too, every row with a distinct id from `ids` (and maybe a stray row).
#[hegel::test_helper]
fn draw_tree(tc: &TestCase, names: &[&str], ids: &dyn Fn(&TestCase) -> i64) -> Tree {
    let mut tree = Tree::default();
    let fresh = |tc: &TestCase, tree: &Tree| loop {
        let id = ids(tc);
        if !tree.ids.contains(&id) {
            return id;
        }
    };
    let cased = |tc: &TestCase, n: &str| if tc.draw(gs::booleans()) { n.to_string() } else { n.to_uppercase() };
    for c in tc.draw(gs::subsequences(names)) {
        let id = fresh(tc, &tree);
        tree.ids.insert(id);
        let mut node = CategoryNode { id, name: cased(tc, c), tags: Vec::new() };
        for t in tc.draw(gs::subsequences(names)) {
            let id = fresh(tc, &tree);
            tree.ids.insert(id);
            node.tags.push(TagNode { id, name: cased(tc, t), tracks: BTreeSet::new(), strays: 0 });
        }
        tree.categories.push(node);
    }
    if tc.draw(gs::booleans()) {
        let stray = fresh(tc, &tree);
        tree.ids.insert(stray);
    }
    tree
}

/// A new category or tag takes the id the other database gives it when that one can store it and
/// doesn't use it, so both agree; otherwise an id neither uses: past every category's for a
/// category, and for a tag one from its names (ignoring case) that fits exportExt.pdb, the next
/// free one when that's taken.
#[hegel::test(test_cases = 60)]
fn prop_new_categories_and_tags_get_ids_both_databases_can_share(tc: TestCase) {
    const NAMES: &[&str] = &["Genre", "Mood", "Situation"];
    let small = |tc: &TestCase| tc.draw(gs::integers::<i64>().min_value(1).max_value(12));
    let any = |tc: &TestCase| match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => tc.draw(gs::integers::<i64>().min_value(i64::from(u32::MAX) - 2).max_value(i64::from(u32::MAX) + 2)),
        1 => tc.draw(gs::integers::<i64>().min_value(0x1_0000).max_value(0x1_0010)),
        _ => tc.draw(gs::integers::<i64>().min_value(1).max_value(12)),
    };
    let tree = draw_tree(&tc, NAMES, &small);
    let other = draw_tree(&tc, NAMES, &any);
    let ids = Ids::of([&tree, &other]);
    let used: BTreeSet<i64> = tree.ids.union(&other.ids).copied().collect();
    let max_category = tree.categories.iter().chain(&other.categories).map(|c| c.id).max().unwrap_or(0);
    for source in [Source::ExportExt, Source::OneLibrary] {
        let usable = |id: i64| Ids::fits(source, id) && !tree.ids.contains(&id);
        for name in NAMES.iter().flat_map(|n| [n.to_string(), n.to_lowercase()]) {
            let got = ids.category(source, &tree, Some(&other), &name);
            match other.category(&name).map(|c| c.id).filter(|id| usable(*id)) {
                Some(theirs) => assert_eq!(got, theirs, "{name}: the other database's id"),
                // The next free id, or the smallest free one when none past every category's fits
                // (LOC-37).
                None => assert!(
                    Ids::fits(source, got)
                        && !used.contains(&got)
                        && (got > max_category
                            || (max_category + 1..)
                                .take_while(|id| Ids::fits(source, *id))
                                .all(|id| used.contains(&id))),
                    "{name}: {got}, used {used:?}"
                ),
            }
            for tag in NAMES {
                let got = ids.tag(source, &tree, Some(&other), &name, tag);
                match other.tag(&name, tag).map(|(_, t)| t.id).filter(|id| usable(*id)) {
                    Some(theirs) => assert_eq!(got, theirs, "{name}/{tag}: the other database's id"),
                    None => {
                        assert!((0x1_0000..=i64::from(u32::MAX)).contains(&got) && !used.contains(&got), "{got}");
                        let alone = Ids::of([&tree]);
                        let shouted = alone.tag(source, &tree, None, &name.to_uppercase(), &tag.to_uppercase());
                        assert_eq!(alone.tag(source, &tree, None, &name, tag), shouted, "ignoring case");
                        // Taken by a row of this database: the next one along.
                        let mut taken = tree.clone();
                        taken.ids.insert(shouted);
                        let next = Ids::of([&taken]).tag(source, &taken, None, &name, tag);
                        assert_eq!(next, if shouted == i64::from(u32::MAX) { 0x1_0000 } else { shouted + 1 });
                    }
                }
            }
        }
    }
    // A category or tag just planned is taken too.
    let mut ids = Ids::of([&tree]);
    let id = ids.category(Source::OneLibrary, &tree, None, "Venue");
    ids.take(id, true);
    let next = ids.category(Source::OneLibrary, &tree, None, "Other");
    assert!(next > id && !tree.ids.contains(&next), "{next} after {id}");
}

/// A tree with `categories` (the first holding `first_tags` tags, the rest two each), ids from 1,
/// and drawn tracks of `keys` on its tags.
#[hegel::test_helper]
fn tree_of(tc: &TestCase, categories: &[&str], first_tags: usize, keys: &[String]) -> Tree {
    let mut tree = Tree::default();
    let mut next = 0;
    for (i, c) in categories.iter().enumerate() {
        next += 1;
        let mut node = CategoryNode { id: next, name: c.to_string(), tags: Vec::new() };
        for n in 0..if i == 0 { first_tags } else { 2 } {
            next += 1;
            let tracks = keys.iter().filter(|_| tc.draw(gs::weighted_booleans(0.2))).cloned().collect();
            node.tags.push(TagNode { id: next, name: format!("Tag {n}"), tracks, strays: 0 });
        }
        tree.categories.push(node);
    }
    tree.ids = (1..=next).collect();
    tree
}

/// Giving tracks their tags in a database (as merge and convert do): every tag ends up on its
/// track, matched by name ignoring case and created where missing (spelled as the other database
/// spells it), unless rekordbox's limits (4 categories, 50 tags in one) leave it out, which the
/// warning says. The steps lead to the tree returned, and the tracks counted are those that
/// gained a tag.
#[hegel::test(test_cases = 30)]
fn prop_carried_tags_reach_their_tracks_within_rekordboxs_limits(tc: TestCase) {
    let library = six_tracks();
    let keys: Vec<String> = library.tracks.iter().map(|t| paths::file_key(&t.file_path)).collect();
    let pair = |c: &str, t: &str| (c.to_string(), t.to_string());
    let choices = [
        pair("Genre", "Tag 1"),
        pair("genre", "tag 1"),
        pair("Genre", "New"),
        pair("Venue", "Club"),
        pair("venue", "club"),
        pair("Mood", "Dark"),
        pair("Situation", "Tag 0"),
    ];
    // Room to spare, and every category taken with the first one full.
    let all: [&str; MAX_CATEGORIES] = ["Genre", "Components", "Situation", "Mood"];
    for full in [false, true] {
        let categories: &[&str] = match full {
            true => &all,
            false => &all[..tc.draw(gs::integers::<usize>().max_value(all.len() - 1))],
        };
        let tree = tree_of(&tc, categories, if full { MAX_TAGS } else { 2 }, &keys);
        let other = tc.draw(gs::booleans()).then(|| {
            let mut other = tree_of(&tc, &["VENUE", "genre"], 1, &[]);
            other.categories[0].tags[0].name = "CLUB".into();
            other
        });
        // A tag named twice, in two spellings, on one track; beyond the limits when full.
        let mut wanted: Wanted = vec![(1, keys[0].clone(), vec![pair("Genre", "Tag 1"), pair("GENRE", "TAG 1")])];
        if full {
            wanted.push((2, keys[1].clone(), vec![pair("Venue", "Club"), pair("Genre", "New")]));
        }
        for (i, key) in keys.iter().enumerate().skip(2) {
            let tags: TagNames = choices.iter().filter(|_| tc.draw(gs::weighted_booleans(0.3))).cloned().collect();
            wanted.push((i as u32 + 1, key.clone(), tags));
        }
        let (ops, after, carried) = carry_ops(Source::OneLibrary, &tree, other.as_ref(), &wanted);
        let mut replayed = tree.clone();
        for op in &ops {
            replayed.apply(op);
        }
        assert_eq!(replayed, after, "the steps lead to the tree returned");
        for (_, key, tags) in &wanted {
            for (c, t) in tags {
                let path = format!("{c}/{t}");
                let category = after.category(c);
                match after.tag(c, t) {
                    Some((_, tag)) => {
                        assert!(tag.tracks.contains(key), "{path} on {key}");
                        assert!(!carried.skipped.contains(&path), "{path} is there, but skipped");
                    }
                    None => {
                        assert!(carried.skipped.contains(&path), "{path} is missing, not skipped");
                        let limit = match category {
                            Some(c) => c.tags.len() >= MAX_TAGS,
                            None => after.categories.len() >= MAX_CATEGORIES,
                        };
                        assert!(limit, "{path} was left out within rekordbox's limits");
                    }
                }
            }
        }
        let had = |tree: &Tree, id: i64, key: &String| {
            tree.categories.iter().flat_map(|c| &c.tags).any(|t| t.id == id && t.tracks.contains(key))
        };
        let gained: BTreeSet<String> = after
            .categories
            .iter()
            .flat_map(|c| &c.tags)
            .flat_map(|t| t.tracks.iter().filter(|k| !had(&tree, t.id, k)))
            .cloned()
            .collect();
        assert_eq!(carried.tracks, gained);
        for path in &carried.created {
            let (c, t) = split_path(path).unwrap();
            let theirs = match t {
                None => other.as_ref().and_then(|o| o.category(c)).map(|c| c.name.clone()),
                Some(t) => other.as_ref().and_then(|o| o.tag(c, t)).map(|(_, t)| t.name.clone()),
            };
            assert!(theirs.is_none_or(|n| path.ends_with(&n)), "{path}: spelled as the other database does");
            let there = |tree: &Tree| match t {
                None => tree.categories.iter().any(|x| x.name == c),
                Some(t) => tree.categories.iter().any(|x| x.name == c && x.tags.iter().any(|y| y.name == t)),
            };
            assert!(there(&after) && !there(&tree), "{path} was created");
        }
        let warning = carried.warning("exportLibrary.db");
        assert_eq!(warning.is_some(), !carried.skipped.is_empty(), "{warning:?}");
        if let Some(w) = warning {
            assert!(
                w.starts_with(&format!("{} My Tag(s) weren't added to exportLibrary.db", carried.skipped.len())),
                "{w}"
            );
        }
        if full {
            assert!(carried.skipped.contains("Venue/Club") && carried.skipped.contains("Genre/New"));
        }
        let preview = carry_preview(&DbTags::new(tree.clone(), &library), None, &wanted);
        assert_eq!(preview.skipped, carry_ops(Source::ExportExt, &tree, None, &wanted).2.skipped);
    }
}

/// OneLibrary rows that belong to nothing (a tag whose parent isn't a category, a link to a tag
/// or a track that isn't there) are counted as strays and read as nothing else: the tree is the
/// one without them.
#[hegel::test(test_cases = 20)]
fn prop_rows_that_point_nowhere_are_counted_and_left_out(tc: TestCase) {
    let library = six_tracks();
    let mut one = onelibrary_of(&library);
    one.add_my_tag(1, 0, "Genre", true).unwrap();
    one.add_my_tag(2, 1, "Deep", false).unwrap();
    let linked: Vec<u32> = tc.draw(gs::subsequences(&[1, 2, 3, 4, 5, 6]));
    one.link_my_tag(2, &linked).unwrap();
    let clean = plus_tree(&one, &library).unwrap();
    assert_eq!(clean.strays, 0);
    let (orphans, gone_tracks, gone_tags) = (
        tc.draw(gs::integers::<i64>().min_value(0).max_value(3)),
        tc.draw(gs::integers::<u32>().max_value(3)),
        tc.draw(gs::integers::<i64>().min_value(0).max_value(3)),
    );
    for n in 0..orphans {
        // Under the tag, or under a parent that isn't there.
        let parent = if n % 2 == 0 { 2 } else { 900 + n };
        one.connection()
            .execute(
                "INSERT INTO myTag (myTag_id, sequenceNo, name, attribute, myTag_id_parent) VALUES (?1, 0, 'Orphan', 0, ?2)",
                [100 + n, parent],
            )
            .unwrap();
    }
    let missing: Vec<u32> = (0..gone_tracks).map(|n| 700 + n).collect();
    one.link_my_tag(2, &missing).unwrap();
    for n in 0..gone_tags {
        one.connection().execute("INSERT INTO myTag_content (myTag_id, content_id) VALUES (?1, 1)", [500 + n]).unwrap();
    }
    let tree = plus_tree(&one, &library).unwrap();
    let strays = tree.strays + tree.categories.iter().flat_map(|c| &c.tags).map(|t| t.strays).sum::<usize>();
    assert_eq!(strays, (orphans + i64::from(gone_tracks) + gone_tags) as usize);
    let mut without = tree.clone();
    without.strays = 0;
    for t in without.categories.iter_mut().flat_map(|c| &mut c.tags) {
        t.strays = 0;
    }
    without.ids.retain(|id| clean.ids.contains(id));
    assert_eq!(without, clean, "the rows that belong somewhere read as they did");
}

/// [`new_ext`]: a new exportExt.pdb holds the drawn categories and tags in order (up to
/// rekordbox's limits, the rest said as skipped) and links exactly the tracks that carry them,
/// and nothing of its template.
#[hegel::test(test_cases = 30)]
fn prop_a_new_export_ext_holds_the_tags_given_and_nothing_else(tc: TestCase) {
    let library = six_tracks();
    let names = || gs::sampled_from(vec!["Genre", "Deep", "Peak Time", "Ünï", "x", "Situation"]);
    let mut categories: Vec<loclib_rekordbox_db::masterdb::TagCategory> = Vec::new();
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(MAX_CATEGORIES + 1)) {
        let name = tc.draw(names()).to_string();
        if categories.iter().any(|c| c.name == name) {
            continue;
        }
        let mut tags: Vec<loclib_rekordbox_db::masterdb::TagEntry> = Vec::new();
        for _ in 0..tc.draw(gs::integers::<usize>().max_value(3)) {
            let name = tc.draw(names()).to_string();
            if tags.iter().any(|t| t.name == name) {
                continue;
            }
            let ids: BTreeSet<u32> =
                tc.draw(gs::vecs(gs::integers::<u32>().min_value(1).max_value(6))).into_iter().collect();
            tags.push(loclib_rekordbox_db::masterdb::TagEntry { name, track_ids: ids.into_iter().collect() });
        }
        categories.push(loclib_rekordbox_db::masterdb::TagCategory { name, tags });
    }
    let given = DbTags::collection(&categories, &library);
    let (bytes, carried) = new_ext(&given, &library).unwrap();
    let got = DbTags::ext(&bytes, &library).unwrap();
    let kept: Vec<CategoryNode> = given.tree.categories.iter().take(MAX_CATEGORIES).cloned().collect();
    assert_eq!(got.tree.categories, kept);
    assert_eq!(got.tree.strays, 0, "nothing of the template is left");
    let past: BTreeSet<String> = given
        .tree
        .categories
        .iter()
        .skip(MAX_CATEGORIES)
        .flat_map(|c| c.tags.iter().filter(|t| !t.tracks.is_empty()).map(move |t| format!("{}/{}", c.name, t.name)))
        .collect();
    assert_eq!(carried.skipped, past);
}

/// `bytes` with `at` (a file offset) holding `value`.
fn patch_u32(bytes: &mut [u8], at: usize, value: u32) {
    bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
}

/// exportExt.pdb rows that belong to nothing (a link to a tag that isn't there, a second category
/// row with an id already used) are counted as strays and read as nothing else, and moving the
/// links to a rebuilt export.pdb's track ids drops exactly the links to a missing tag.
#[hegel::test(test_cases = 20)]
fn prop_ext_rows_that_point_nowhere_are_strays_and_dropped_on_remap(tc: TestCase) {
    let library = six_tracks();
    let linked: Vec<u32> = tc.draw(gs::subsequences(&[1, 2, 3, 4, 5, 6]));
    let tag =
        |name: &str, track_ids: Vec<u32>| loclib_rekordbox_db::masterdb::TagEntry { name: name.into(), track_ids };
    let categories = [
        loclib_rekordbox_db::masterdb::TagCategory {
            name: "Genre".into(),
            tags: vec![tag("Deep", linked.clone()), tag("House", vec![])],
        },
        loclib_rekordbox_db::masterdb::TagCategory { name: "Venue".into(), tags: vec![tag("Club", vec![])] },
    ];
    let (mut bytes, _) = new_ext(&DbTags::collection(&categories, &library), &library).unwrap();
    let clean = ext_tree(&parse_ext(bytes.clone(), Path::new("x")).unwrap(), &library);
    assert_eq!(clean.strays, 0);
    let db = ExtDatabase::from_bytes(bytes.clone()).unwrap();
    let gone = tc.draw(gs::integers::<usize>().max_value(linked.len()));
    for &at in &db.row_locations(ExtTableType::TagTracks)[..gone] {
        patch_u32(&mut bytes, at + 8, 9999); // the tag id
    }
    let twin = tc.draw(gs::booleans());
    if twin {
        // House becomes a second category with Genre's id.
        let i = db.tags.iter().position(|t| t.name == "House").unwrap();
        let genre = db.tags.iter().find(|t| t.name == "Genre").unwrap().id;
        let at = db.row_locations(ExtTableType::Tags)[i];
        patch_u32(&mut bytes, at + 0x14, genre);
        patch_u32(&mut bytes, at + 0x18, 0x0100_0000);
    }
    let tree = ext_tree(&parse_ext(bytes.clone(), Path::new("x")).unwrap(), &library);
    assert_eq!(tree.strays, gone + usize::from(twin));
    let shape = |t: &Tree| t.categories.iter().map(|c| (c.name.clone(), c.tags.len())).collect::<Vec<_>>();
    let mut expected = shape(&clean);
    expected[0].1 -= usize::from(twin);
    assert_eq!(shape(&tree), expected);
    assert_eq!(tree.categories[0].tags[0].tracks.len(), linked.len() - gone);
    let (out, dropped) = remap_ext(bytes, Some(&library), &library).unwrap();
    assert_eq!(dropped, gone);
    if let Some(out) = out {
        let after = ext_tree(&parse_ext(out, Path::new("x")).unwrap(), &library);
        let deep = &after.categories[0].tags[0];
        assert_eq!(deep.tracks.len(), linked.len() - gone);
        assert_eq!(deep.strays, 0);
    }
}

/// A damaged exportExt.pdb (bytes past its header changed, in a My Tag row or anywhere, or the
/// file cut short) is read or refused with an error naming it, never a crash; a My Tag whose name
/// is of no kind of string rekordbox writes is always refused.
#[hegel::test(test_cases = 100)]
fn prop_a_damaged_export_ext_is_read_or_refused(tc: TestCase) {
    let mut bytes = EXT_TEMPLATE.to_vec();
    let rows = ExtDatabase::from_bytes(bytes.clone()).unwrap().row_locations(ExtTableType::Tags).to_vec();
    let unnamed = tc.draw(gs::booleans());
    if unnamed {
        // A near name's offset is the row's byte 0x1d; its first byte says what kind of string.
        let row = tc.draw(gs::sampled_from(rows.clone()));
        assert_eq!(u16::from_le_bytes([bytes[row], bytes[row + 1]]) & 0x04, 0, "a near name");
        let kind = tc.draw(gs::sampled_from(vec![0x00u8, 0x02, 0x3e, 0x42, 0x92, 0xfe]));
        let name_at = row + usize::from(bytes[row + 0x1d]);
        bytes[name_at] = kind;
    } else {
        for _ in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(4)) {
            let at = if tc.draw(gs::booleans()) {
                tc.draw(gs::sampled_from(rows.clone())) + tc.draw(gs::integers::<usize>().max_value(0x20))
            } else {
                tc.draw(gs::integers::<usize>().min_value(0x1c).max_value(bytes.len() - 1))
            };
            bytes[at] = tc.draw(gs::integers::<u8>());
        }
        if tc.draw(gs::booleans()) {
            let len = tc.draw(gs::integers::<usize>().max_value(bytes.len()));
            bytes.truncate(len);
        }
    }
    let path = Path::new("PIONEER/rekordbox/exportExt.pdb");
    match parse_ext(bytes, path) {
        Ok(_) => assert!(!unnamed, "a name of no kind was read"),
        Err(e) => assert!(e.to_string().contains("exportExt.pdb"), "{e}"),
    }
}

/// My Tags by track name each track's tags as `Category/Tag`, in the categories' and tags' order,
/// whichever tracks share its file; a tag's tracks the library doesn't hold are left out.
#[hegel::test(test_cases = 50)]
fn prop_tags_by_track_name_each_tracks_tags(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let n = tc.draw(gs::integers::<u32>().max_value(4));
    let library = Library {
        tracks: (1..=n)
            .map(|id| Track {
                id,
                file_path: format!("/Music/{}.mp3", tc.draw(gs::sampled_from(vec!["a", "A", "Ü"]))),
                ..Default::default()
            })
            .collect(),
        ..Default::default()
    };
    let categories: Vec<loclib_rekordbox_db::masterdb::TagCategory> = (0..tc
        .draw(gs::integers::<usize>().max_value(3)))
        .map(|c| loclib_rekordbox_db::masterdb::TagCategory {
            name: format!("C{c}"),
            tags: (0..tc.draw(gs::integers::<usize>().max_value(3)))
                .map(|t| loclib_rekordbox_db::masterdb::TagEntry {
                    name: format!("T{t}"),
                    track_ids: tc
                        .draw(gs::vecs(gs::integers::<u32>().min_value(1).max_value(6)).unique(true).max_size(4)),
                })
                .collect(),
        })
        .collect();
    let by_track = TagsByTrack::from_collection(&categories, &library);
    for t in &library.tracks {
        let want: Vec<String> = categories
            .iter()
            .flat_map(|c| {
                c.tags.iter().filter(|g| g.track_ids.contains(&t.id)).map(move |g| format!("{}/{}", c.name, g.name))
            })
            .collect();
        assert_eq!(by_track.of(t), want, "{t:?}");
    }
    assert!(by_track.by_id.len() <= library.tracks.len(), "only the library's tracks: {by_track:?}");
}
