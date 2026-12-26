use std::path::Path;

use super::*;
use crate::op::AnyPlanned;
use crate::{anlz, pdb};
use loclib_rekordbox_db::masterdb::{self, DEFAULT_KEY};

/// A rekordbox folder with the collection `masterdb`'s tests use: One More Time with
/// rekordbox's analysis files (the demo export's) and artwork, Never Grow Old in Dropbox
/// through Cloud Library Sync, and Only Here, whose audio isn't on this computer.
struct Computer {
    dir: tempfile::TempDir,
}

impl Computer {
    fn new() -> Computer {
        Computer::with("")
    }

    /// [`Computer::new`], with `sql` run on the collection first.
    fn with(sql: &str) -> Computer {
        let dir = tempfile::tempdir().unwrap();
        let rb = dir.path().join("rekordbox");
        let music = dir.path().join("Music");
        let f = loclib_rekordbox_db::test_util::sample();
        f.exec(sql);
        f.exec(&format!(
            "UPDATE djmdContent SET FolderPath = '{}/One More Time.mp3' WHERE ID = '84935471';
                 UPDATE djmdContent SET FolderPath = '/contents_7/Floorplan/ngo.mp3' WHERE ID = '205356547';
                 UPDATE djmdContent SET FolderPath = '{}/Only Here.mp3' WHERE ID = '4';",
            music.display(),
            music.join("gone").display()
        ));
        std::fs::create_dir_all(&rb).unwrap();
        std::fs::write(rb.join("master.db"), f.encrypted(DEFAULT_KEY)).unwrap();
        std::fs::create_dir_all(&music).unwrap();
        std::fs::write(music.join("One More Time.mp3"), b"one more time").unwrap();
        let synced = dir.path().join("Dropbox/rekordbox/contents_7/Floorplan/ngo.mp3");
        std::fs::create_dir_all(synced.parent().unwrap()).unwrap();
        std::fs::write(&synced, b"never grow old").unwrap();
        let anlz = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("tests/fixtures/rekordcrate/demo_tracks/PIONEER/USBANLZ/P016/0000875E");
        let share = rb.join("share/PIONEER/USBANLZ/P016/0000875E");
        std::fs::create_dir_all(&share).unwrap();
        for e in std::fs::read_dir(anlz).unwrap() {
            let e = e.unwrap();
            std::fs::copy(e.path(), share.join(e.file_name())).unwrap();
        }
        let art = rb.join("share/PIONEER/Artwork/00001");
        std::fs::create_dir_all(&art).unwrap();
        std::fs::write(art.join("a1.jpg"), b"jpeg").unwrap();
        std::fs::write(art.join("a1_m.jpg"), b"medium jpeg").unwrap();
        Computer { dir }
    }

    /// rekordbox's analysis files with their cue lists empty, as its `share` folder keeps them:
    /// it holds cues in `master.db` and writes them into the files only when it exports.
    fn without_share_cues(self) -> Computer {
        let share = self.dir.path().join("rekordbox/share/PIONEER/USBANLZ/P016/0000875E");
        for (ext, file) in [("DAT", anlz::CueFile::Dat), ("EXT", anlz::CueFile::Ext)] {
            let path = share.join(format!("ANLZ0000.{ext}"));
            let emptied = anlz::write_cue_points(&std::fs::read(&path).unwrap(), file, &[]).unwrap();
            std::fs::write(&path, emptied).unwrap();
        }
        self
    }

    fn collection(&self) -> Collection {
        masterdb::open(&self.dir.path().join("rekordbox/master.db"), DEFAULT_KEY).unwrap()
    }

    fn cloud(&self) -> CloudFolders {
        CloudFolders { dropbox: Some(self.dir.path().join("Dropbox")), google_drive: None }
    }

    /// An empty folder to export to.
    fn folder(&self, name: &str) -> Device {
        let root = self.dir.path().join(name);
        std::fs::create_dir_all(&root).unwrap();
        Device::open(&root).unwrap()
    }

    fn export(
        &self,
        target: &mut Device,
        opts: &CollectionExportOptions,
    ) -> (CollectionExportPlan, CollectionExportReport) {
        let plan = plan(&self.collection(), &self.cloud(), target, opts, true, &Ctx::silent()).unwrap();
        let report = apply(&plan, target, None, &Ctx::silent()).unwrap();
        (plan, report)
    }
}

#[test]
fn exports_the_collection_to_a_folder_players_read() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let (plan, report) = pc.export(&mut target, &CollectionExportOptions::default());
    assert_eq!(plan.missing, ["Somebody - Only Here"]);
    assert!(plan.warnings.iter().any(|w| w.contains("intelligent playlist")), "{:?}", plan.warnings);
    assert_eq!((report.tracks, report.playlists), (2, 1));

    let one = target.library_plus().unwrap();
    for lib in [pdb::read_library(&target.path(paths::EXPORT_PDB)).unwrap(), one.library().unwrap()] {
        let paths: Vec<&str> = lib.tracks.iter().map(|t| t.file_path.as_str()).collect();
        assert!(paths.contains(&"/Contents/Daft Punk/Discovery/One More Time.mp3"), "{paths:?}");
        assert!(paths.contains(&"/Contents/Floorplan/UnknownAlbum/ngo.mp3"), "{paths:?}");
        let friday = lib.find_playlist("Shows/Friday").unwrap();
        assert_eq!(friday.track_ids.len(), 2);
        assert!(lib.find_playlist("Recent").is_none(), "intelligent playlists stay behind");
        assert!(lib.history.is_empty());
        for t in &lib.tracks {
            let audio = std::fs::read(target.path(&paths::key(&t.file_path))).unwrap();
            assert!(audio == b"one more time" || audio == b"never grow old");
        }
    }
    let lib = target.library().unwrap();
    let t = lib.tracks.iter().find(|t| t.title == "One More Time").unwrap();
    // Where rekordbox puts it, which is where an XDJ-RX3 looks.
    assert_eq!(t.analyze_path, format!("/{}/ANLZ0000.DAT", anlz::AnalysisFolder::of(&t.file_path)));
    let dat = std::fs::read(target.path(&paths::key(&t.analyze_path))).unwrap();
    assert_eq!(anlz::read_path(&dat).unwrap().as_deref(), Some(t.file_path.as_str()));
    for ext in ["EXT", "2EX"] {
        let other = t.analyze_path.replace(".DAT", &format!(".{ext}"));
        let bytes = std::fs::read(target.path(&paths::key(&other))).unwrap();
        assert_eq!(anlz::read_path(&bytes).unwrap().as_deref(), Some(t.file_path.as_str()));
    }
    let art = t.artwork_path.as_deref().unwrap();
    assert_eq!(art, "/PIONEER/Artwork/00001/a1.jpg");
    assert_eq!(std::fs::read(target.path(&medium_variant(&paths::key(art)))).unwrap(), b"medium jpeg");
    let ext = std::fs::read(target.path(&paths::key(&t.analyze_path.replace(".DAT", ".EXT")))).unwrap();
    assert_eq!(report.cues, anlz::read_cue_points(&dat, Some(&ext)).unwrap().len(), "OneLibrary's cue rows");

    let tags = crate::tags::read(&target).unwrap();
    let names: Vec<(&str, Vec<&str>)> =
        tags.categories.iter().map(|c| (c.name.as_str(), c.tags.iter().map(|t| t.name.as_str()).collect())).collect();
    assert_eq!(names, [("Genre", vec!["Deep"]), ("Situation", vec!["Peak"])]);
    assert_eq!(tags.sources, [crate::tags::Source::ExportExt, crate::tags::Source::OneLibrary], "both databases");
    assert!(tags.differences.is_empty() && tags.warnings.is_empty(), "{:?} {:?}", tags.differences, tags.warnings);
    let peak = &tags.categories[1].tags[0];
    assert_eq!(peak.sources.len(), 2);
    assert_eq!(peak.tracks.len(), 2);
    let ext = std::fs::read(target.path(paths::EXPORT_EXT_PDB)).unwrap();
    let listed = pdb::read_library(&target.path(paths::EXPORT_PDB)).unwrap();
    assert_eq!(DbTags::ext(&ext, &listed).unwrap().tagged(), 2, "export.pdb's tracks carry them in exportExt.pdb");
    assert_eq!(report.tagged_tracks, 2);
    assert_eq!(record(&target).unwrap().unwrap().collection, plan.collection);
}

/// A collection with more My Tag categories than a player's drive holds (rekordbox's four) is
/// exported, and the export says which tags it left out of exportExt.pdb.
#[test]
fn tags_beyond_rekordboxs_categories_are_left_out_saying_so() {
    use std::sync::Mutex;

    use crate::progress::CancelToken;

    let pc = Computer::with(
        "INSERT INTO djmdMyTag (ID, Seq, Name, Attribute, ParentID) VALUES
             ('300', 2, 'Mood', 1, 'root'), ('301', 0, 'Dark', 0, '300'),
             ('400', 3, 'Era', 1, 'root'), ('401', 0, 'Nineties', 0, '400'),
             ('500', 4, 'Energy', 1, 'root'), ('501', 0, 'Rising', 0, '500');
         INSERT INTO djmdSongMyTag (ID, MyTagID, ContentID, TrackNo) VALUES
             ('t4', '301', '84935471', 3), ('t5', '401', '84935471', 4), ('t6', '501', '84935471', 5);",
    );
    let mut target = pc.folder("Export");
    let warnings = Mutex::new(Vec::new());
    let sink = |e: &Event| {
        if let Event::Warning { message } = e {
            warnings.lock().unwrap().push(message.clone());
        }
    };
    let ctx = Ctx::new(&sink, CancelToken::new());
    let plan = plan(&pc.collection(), &pc.cloud(), &target, &CollectionExportOptions::default(), true, &ctx).unwrap();
    apply(&plan, &mut target, None, &ctx).unwrap();
    let warnings = warnings.into_inner().unwrap();
    let left_out = "1 My Tag(s) weren't added to exportExt.pdb (e.g. ";
    assert!(
        warnings.iter().any(|w| w.starts_with(left_out) && w.ends_with("4 categories of up to 50 tags")),
        "{warnings:?}"
    );
}

/// rekordbox's intelligent playlists hold the tracks their rules match. One a filter can say gets
/// a smart rule for the target, which the next export takes away once it's gone; the plan says
/// which one a filter can't say.
#[test]
fn intelligent_playlists_hold_what_their_rules_match() {
    let node = |any: bool, conditions: &str| {
        format!(r#"<NODE Id="1" LogicalOperator="{}" AutomaticUpdate="1">{conditions}</NODE>"#, if any { 2 } else { 1 })
    };
    let condition = |property: &str, operator: u8, value: &str| {
        format!(
            r#"<CONDITION PropertyName="{property}" Operator="{operator}" ValueUnit="" ValueLeft="{value}" ValueRight=""/>"#
        )
    };
    let recent = node(false, &(condition("genre", 8, "house") + &condition("myTag", 8, "201")));
    let floor = node(true, &condition("artist", 10, "floor"));
    let pc = Computer::with(&format!(
        "UPDATE djmdPlaylist SET SmartList = '{recent}' WHERE ID = '12';
         INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, SmartList) VALUES ('14', 3, 'Floor', 4, 'root', '{floor}');"
    ));
    let mut target = pc.folder("Export");
    let (plan, _) = pc.export(&mut target, &CollectionExportOptions::default());
    let rules: Vec<(&str, &str)> = plan.smart.iter().map(|s| (s.path.as_str(), s.filter.as_str())).collect();
    assert_eq!(rules, [("Recent", r#"genre:"house" tag:"Situation/Peak""#)]);
    let says = |what: &str| plan.warnings.iter().any(|w| w.contains(what));
    assert!(says(r#"1 intelligent playlist(s) are exported as the tracks they hold now"#), "{:?}", plan.warnings);
    assert!(says(r#"Floor: artist starts with "floor""#), "{:?}", plan.warnings);
    let lib = target.library().unwrap();
    let titles = |path: &str| -> Vec<String> {
        let p = lib.find_playlist(path).unwrap_or_else(|| panic!("{path} wasn't exported"));
        p.track_ids.iter().map(|id| lib.track(*id).unwrap().title.clone()).collect()
    };
    assert_eq!(titles("Recent"), ["One More Time"]);
    assert_eq!(titles("Floor"), ["Never Grow Old"]);
    assert_eq!(record(&target).unwrap().unwrap().smart, ["Recent"]);

    // Its rules gone, Recent stays behind, and its smart rule goes.
    let mut collection = pc.collection();
    collection.smart_lists.remove(&12);
    let again =
        super::plan(&collection, &pc.cloud(), &target, &CollectionExportOptions::default(), true, &Ctx::silent())
            .unwrap();
    assert!(again.smart.is_empty());
    assert_eq!(again.smart_gone, ["Recent"]);
    assert!(again.warnings.iter().any(|w| w.contains("Recent: its rules can't be read")), "{:?}", again.warnings);
}

/// Intelligent playlists on the title, with any of rekordbox's text operators: those a filter
/// can say (contains, doesn't contain) get a smart rule saying it, and the plan counts the others,
/// exported as the tracks they hold now, naming the first; either way each holds the tracks its
/// condition matches.
#[hegel::test(test_cases = 6)]
#[hegel::explicit_test_case(lists = vec![(10u8, "o"), (8u8, "never"), (2u8, "here")])]
fn prop_intelligent_playlists_get_a_rule_when_a_filter_can_say_it(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let operators = vec![1u8, 2, 8, 9, 10, 11];
    let values = vec!["never", "one more time", "o", "here"];
    let lists: Vec<(u8, &str)> =
        tc.draw(gs::vecs(gs::tuples!(gs::sampled_from(operators), gs::sampled_from(values))).min_size(1).max_size(4));
    // The collection's own intelligent playlist, Recent, as one a filter can say.
    let recent = r#"<NODE Id="1" LogicalOperator="1" AutomaticUpdate="1"><CONDITION PropertyName="genre" Operator="8" ValueUnit="" ValueLeft="house" ValueRight=""/></NODE>"#;
    let recent = format!("UPDATE djmdPlaylist SET SmartList = '{recent}' WHERE ID = '12';");
    let sql: String = std::iter::once(recent)
        .chain(lists.iter()
        .enumerate()
        .map(|(i, (operator, value))| {
            let node = format!(
                r#"<NODE Id="1" LogicalOperator="1" AutomaticUpdate="1"><CONDITION PropertyName="name" Operator="{operator}" ValueUnit="" ValueLeft="{value}" ValueRight=""/></NODE>"#
            );
            format!(
                "INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID, SmartList) VALUES ('{}', {}, 'Smart {i}', 4, 'root', '{node}');",
                30 + i,
                10 + i
            )
        }))
        .collect();
    let pc = Computer::with(&sql);
    let mut target = pc.folder("Export");
    let (plan, _) = pc.export(&mut target, &CollectionExportOptions::default());
    let lib = target.library().unwrap();
    let sayable = |op: u8| matches!(op, 8 | 9);
    for (i, (operator, value)) in lists.iter().enumerate() {
        let path = format!("Smart {i}");
        let rule = plan.smart.iter().find(|s| s.path == path).map(|s| s.filter.as_str());
        let minus = if *operator == 9 { "-" } else { "" };
        let want = sayable(*operator).then(|| format!(r#"{minus}title:"{value}""#));
        assert_eq!(rule, want.as_deref(), "{path}: {:?}", plan.smart);
        let matches = |title: &str| {
            let title = title.to_lowercase();
            match operator {
                1 => title == *value,
                2 => title != *value,
                8 => title.contains(value),
                9 => !title.contains(value),
                10 => title.starts_with(value),
                _ => title.ends_with(value),
            }
        };
        let mut want: Vec<&str> = lib.tracks.iter().filter(|t| matches(&t.title)).map(|t| t.title.as_str()).collect();
        let held = lib.find_playlist(&path).unwrap_or_else(|| panic!("{path} wasn't exported: {:?}", plan.warnings));
        let mut got: Vec<&str> = held.track_ids.iter().map(|id| lib.track(*id).unwrap().title.as_str()).collect();
        want.sort();
        got.sort();
        assert_eq!(got, want, "{path}: title {operator} {value}");
    }
    let plain: Vec<usize> = (0..lists.len()).filter(|i| !sayable(lists[*i].0)).collect();
    let said =
        plan.warnings.iter().find(|w| w.contains("intelligent playlist(s) are exported as the tracks they hold now"));
    match plain.first() {
        None => assert!(said.is_none(), "{said:?}"),
        Some(first) => {
            let said = said.unwrap_or_else(|| panic!("{:?}", plan.warnings));
            assert!(said.starts_with(&format!("{} intelligent playlist(s)", plain.len())), "{said}");
            assert!(said.contains(&format!("(e.g. Smart {first}: name ")), "{said}");
        }
    }
}

#[test]
fn exporting_again_copies_only_what_changed() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let (first, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert!(first.unchanged == 0 && !first.copies.is_empty());
    let (again, report) = pc.export(&mut target, &CollectionExportOptions::default());
    assert!(again.copies.is_empty(), "{:?}", again.copies);
    assert_eq!((again.unchanged, report.copied), (first.copies.len(), 0));

    // Audio rekordbox's collection points at another file.
    std::fs::write(pc.dir.path().join("Music/One More Time.mp3"), b"remastered").unwrap();
    fsutil::set_mtime(&pc.dir.path().join("Music/One More Time.mp3"), 1).unwrap();
    let (changed, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert_eq!(
        changed.copies.iter().map(|c| c.path.as_str()).collect::<Vec<_>>(),
        ["Contents/Daft Punk/Discovery/One More Time.mp3"]
    );
}

#[test]
fn exports_chosen_playlists_and_remembers_them() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    pc.export(&mut target, &CollectionExportOptions::default());
    let opts = CollectionExportOptions { playlists: vec!["Shows".into()], ..Default::default() };
    let (plan, _) = pc.export(&mut target, &opts);
    assert_eq!(plan.tracks, 2);
    assert!(plan.missing.is_empty(), "Only Here isn't in Shows");
    assert_eq!(record(&target).unwrap().unwrap().playlists, ["Shows"]);
    let (again, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert_eq!(again.playlists, ["Shows"], "the last selection");
    let err = plan_err(&pc, &target, &CollectionExportOptions { playlists: vec!["Nope".into()], ..Default::default() });
    assert!(err.to_string().contains("Nope"), "{err}");
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for e in std::fs::read_dir(from).unwrap() {
        let e = e.unwrap();
        match e.file_type().unwrap().is_dir() {
            true => copy_dir(&e.path(), &to.join(e.file_name())),
            false => {
                std::fs::copy(e.path(), to.join(e.file_name())).unwrap();
            }
        }
    }
}

fn plan_err(pc: &Computer, target: &Device, opts: &CollectionExportOptions) -> Error {
    plan(&pc.collection(), &pc.cloud(), target, opts, true, &Ctx::silent()).unwrap_err()
}

#[test]
fn a_library_not_exported_from_the_collection_is_only_replaced_when_asked() {
    let pc = Computer::new();
    let root = pc.dir.path().join("Stick");
    copy_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rekordcrate/demo_tracks"), &root);
    let mut target = Device::open(&root).unwrap();
    let err = plan_err(&pc, &target, &CollectionExportOptions::default());
    assert!(err.to_string().contains("wasn't exported from rekordbox's collection"), "{err}");
    let (plan, report) = pc.export(&mut target, &CollectionExportOptions { replace: true, ..Default::default() });
    assert!(plan.replaces_export);
    assert!(report.undo_copy.is_some(), "what it replaced is in an undo copy");
    assert_eq!(target.library().unwrap().tracks.len(), 2);
}

#[test]
fn loose_files_are_only_removed_when_asked_and_all_brings_everything_back() {
    let pc = Computer::new();
    let mut target = pc.folder("Stick");
    std::fs::create_dir_all(target.path("Contents/Mine")).unwrap();
    std::fs::write(target.path("Contents/Mine/demo.mp3"), b"mine").unwrap();
    let err = plan_err(&pc, &target, &CollectionExportOptions::default());
    assert!(err.to_string().contains("files the export would remove"), "{err}");
    assert!(target.path("Contents/Mine/demo.mp3").is_file());
    pc.export(&mut target, &CollectionExportOptions { replace: true, ..Default::default() });
    assert!(!target.path("Contents/Mine/demo.mp3").exists());

    pc.export(&mut target, &CollectionExportOptions { playlists: vec!["Shows".into()], ..Default::default() });
    let (all, _) = pc.export(&mut target, &CollectionExportOptions { all: true, ..Default::default() });
    assert!(all.playlists.is_empty());
    assert!(record(&target).unwrap().unwrap().playlists.is_empty(), "everything, from now on");
}

#[test]
fn changes_since_the_last_export_are_saved_first() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    pc.export(&mut target, &CollectionExportOptions::default());
    // A player wrote to it: the analysis file of a track it played.
    let lib = target.library().unwrap();
    let dat = target.path(&paths::key(&lib.tracks[0].analyze_path));
    let mut bytes = std::fs::read(&dat).unwrap();
    bytes.push(0);
    std::fs::write(&dat, bytes).unwrap();

    let planned = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    assert!(planned.unsaved.as_ref().is_some_and(|u| u.changed), "{:?}", planned.unsaved);
    let err = apply(&planned, &mut target, None, &Ctx::silent()).unwrap_err();
    assert!(err.to_string().contains("keeping it needs the vault"), "{err}");
    let vault = crate::vault::Vault::open_or_init(pc.dir.path().join("vault")).unwrap();
    let report = apply(&planned, &mut target, Some(&vault), &Ctx::silent()).unwrap();
    assert!(report.saved.is_some(), "the changed state is in the vault");
    let again = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    assert!(again.unsaved.is_none());
}

/// A OneLibrary on the target that can't be read may hold what a CDJ-3000X recorded there,
/// which the export would build over: it's saved in the vault first, as pack saves one.
#[test]
fn a_onelibrary_that_cant_be_read_is_saved_first() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    pc.export(&mut target, &CollectionExportOptions::default());
    std::fs::write(target.path(paths::LIBRARY_PLUS_DB), b"not a database").unwrap();

    let planned = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    assert!(planned.unsaved.as_ref().is_some_and(|u| u.unreadable_onelibrary), "{:?}", planned.unsaved);
    let err = apply(&planned, &mut target, None, &Ctx::silent()).unwrap_err();
    assert!(err.to_string().contains("keeping it needs the vault"), "{err}");
    assert_eq!(std::fs::read(target.path(paths::LIBRARY_PLUS_DB)).unwrap(), b"not a database");
}

#[test]
fn an_unreadable_analysis_file_leaves_its_track_without_it() {
    let pc = Computer::new();
    let ext = pc.dir.path().join("rekordbox/share/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.EXT");
    std::fs::write(&ext, b"not an analysis file").unwrap();
    let mut target = pc.folder("Export");
    let (planned, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert_eq!(planned.unreadable, ["Daft Punk - One More Time"]);
    let lib = target.library().unwrap();
    let t = lib.tracks.iter().find(|t| t.title == "One More Time").unwrap();
    assert!(target.path(&paths::key(&t.analyze_path)).is_file(), "its .DAT still comes");
    assert!(!target.path(&paths::key(&t.analyze_path.replace(".DAT", ".EXT"))).exists());
}

#[test]
fn an_image_keeps_its_key_from_one_export_to_the_next() {
    let pc = Computer::new();
    let art = pc.dir.path().join("rekordbox/share/PIONEER/Artwork/00002");
    std::fs::create_dir_all(&art).unwrap();
    std::fs::write(art.join("b.jpg"), b"floorplan").unwrap();
    let with_art = |first: bool| {
        let mut c = pc.collection();
        for t in &mut c.library.tracks {
            t.artwork_path = match t.title.as_str() {
                "One More Time" if first => None,
                "Never Grow Old" => Some("/PIONEER/Artwork/00002/b.jpg".into()),
                _ => t.artwork_path.clone(),
            };
        }
        c
    };
    let mut target = pc.folder("Export");
    let first = plan(&with_art(true), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    apply(&first, &mut target, None, &Ctx::silent()).unwrap();
    let art_of = |target: &Device, title: &str| {
        target.library().unwrap().tracks.into_iter().find(|t| t.title == title).unwrap().artwork_path
    };
    assert_eq!(art_of(&target, "Never Grow Old").as_deref(), Some("/PIONEER/Artwork/00001/a1.jpg"));
    // One More Time, earlier in the collection, gets artwork: Never Grow Old's keeps its key.
    let second = plan(&with_art(false), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    assert!(second.copies.iter().all(|c| c.path != "PIONEER/Artwork/00001/a1.jpg"), "{:?}", second.copies);
    apply(&second, &mut target, None, &Ctx::silent()).unwrap();
    assert_eq!(art_of(&target, "Never Grow Old").as_deref(), Some("/PIONEER/Artwork/00001/a1.jpg"));
    assert_eq!(art_of(&target, "One More Time").as_deref(), Some("/PIONEER/Artwork/00001/a2.jpg"));
}

#[test]
fn an_export_cut_off_before_it_was_recorded_is_finished_without_asking() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    pc.export(&mut target, &CollectionExportOptions::default());
    forget(&target).unwrap();
    target.begin(LineageOp::Export, "export rekordbox's collection", None).unwrap();
    let planned = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    assert!(!planned.replaces_export);
    apply(&planned, &mut target, None, &Ctx::silent()).unwrap();
    assert!(target.finished().is_ok() && record(&target).unwrap().is_some());
}

#[test]
fn says_what_cloud_library_sync_has_still_to_bring() {
    let pc = Computer::new();
    let collection = {
        let mut c = pc.collection();
        c.synced_sizes.insert("/pioneer/usbanlz/p016/0000875e/anlz0000.ext".into(), 1);
        c
    };
    let target = pc.folder("Export");
    let planned =
        plan(&collection, &pc.cloud(), &target, &CollectionExportOptions::default(), true, &Ctx::silent()).unwrap();
    assert_eq!(planned.syncing, ["Daft Punk - One More Time"]);
    let gone =
        plan(&collection, &CloudFolders::default(), &target, &CollectionExportOptions::default(), true, &Ctx::silent())
            .unwrap();
    assert!(gone.missing.contains(&"Floorplan - Never Grow Old".to_string()), "{:?}", gone.missing);
}

/// A drawn collection (tracks whose audio may not be on this computer, some with rekordbox's
/// analysis files, playlists in and out of a folder, a chosen few of them or all) exports as a
/// library holding exactly the chosen tracks found here, their audio byte for byte, the
/// analysis naming each track's new path, and the playlists in their order without the tracks
/// left out. Exporting again copies nothing.
#[hegel::test(test_cases = 4)]
fn prop_a_drawn_collection_exports_exactly_what_is_here(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let rb = dir.path().join("rekordbox");
    let music = dir.path().join("Music");
    std::fs::create_dir_all(&music).unwrap();
    let anlz = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/rekordcrate/demo_tracks/PIONEER/USBANLZ/P016/0000875E");
    let share = rb.join("share/PIONEER/USBANLZ/P016/0000875E");
    std::fs::create_dir_all(&share).unwrap();
    for e in std::fs::read_dir(anlz).unwrap() {
        let e = e.unwrap();
        std::fs::copy(e.path(), share.join(e.file_name())).unwrap();
    }

    let f = loclib_rekordbox_db::test_util::Fixture::new();
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(5));
    let mut here = Vec::new();
    for i in 0..n {
        let artist = tc.draw(gs::sampled_from(vec!["Daft Punk", "Ünï", "A/B"]));
        let file = music.join(format!("Track {i}.mp3"));
        f.track(&(i + 1).to_string(), &file.to_string_lossy(), artist, &format!("Track {i}"));
        if tc.draw(gs::booleans()) {
            f.exec(&format!(
                    "UPDATE djmdContent SET AnalysisDataPath = '/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.DAT' WHERE ID = '{}'",
                    i + 1
                ));
        }
        let present = tc.draw(gs::weighted_booleans(0.8));
        if present {
            std::fs::write(&file, format!("audio of track {i}")).unwrap();
        }
        here.push(present);
    }
    f.exec("INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID) VALUES ('100', 0, 'Folder', 1, 'root')");
    let lists = tc.draw(gs::integers::<usize>().max_value(3));
    let mut names = Vec::new();
    for p in 0..lists {
        let in_folder = tc.draw(gs::booleans());
        let parent = if in_folder { "100" } else { "root" };
        f.exec(&format!(
                "INSERT INTO djmdPlaylist (ID, Seq, Name, Attribute, ParentID) VALUES ('{}', {p}, 'List {p}', 0, '{parent}')",
                200 + p
            ));
        for (e, k) in tc.draw(gs::vecs(gs::integers::<usize>().max_value(n - 1)).max_size(4)).into_iter().enumerate() {
            f.exec(&format!(
                "INSERT INTO djmdSongPlaylist (ID, PlaylistID, ContentID, TrackNo) VALUES ('{p}-{e}', '{}', '{}', {e})",
                200 + p,
                k + 1
            ));
        }
        names.push(if in_folder { format!("Folder/List {p}") } else { format!("List {p}") });
    }
    std::fs::create_dir_all(&rb).unwrap();
    std::fs::write(rb.join("master.db"), f.plain()).unwrap();
    let collection = masterdb::open(&rb.join("master.db"), DEFAULT_KEY).unwrap();
    let chosen: Vec<String> = tc.draw(gs::subsequences(&names));

    let root = dir.path().join("Export");
    std::fs::create_dir_all(&root).unwrap();
    let mut target = Device::open(&root).unwrap();
    let opts = CollectionExportOptions { playlists: chosen.clone(), ..Default::default() };
    let cloud = CloudFolders::default();
    let planned = plan(&collection, &cloud, &target, &opts, true, &Ctx::silent()).unwrap();
    let report = apply(&planned, &mut target, None, &Ctx::silent()).unwrap();

    // What should be there: the chosen playlists' tracks (or all), less those not here.
    let lib = &collection.library;
    let shown: Vec<&crate::model::Playlist> = lib
        .playlists
        .iter()
        .filter(|p| !p.is_folder && (chosen.is_empty() || chosen.contains(&lib.playlist_path(p.id))))
        .collect();
    let used: FxHashSet<u32> = shown.iter().flat_map(|p| p.track_ids.iter().copied()).collect();
    let in_scope: Vec<&Track> = lib.tracks.iter().filter(|t| chosen.is_empty() || used.contains(&t.id)).collect();
    let present = |t: &Track| here[t.id as usize - 1];
    let mut missing: Vec<String> = in_scope.iter().filter(|t| !present(t)).map(|t| t.display_name()).collect();
    let mut said = planned.missing.clone();
    missing.sort();
    said.sort();
    assert_eq!(said, missing);
    assert_eq!(report.tracks, in_scope.len() - missing.len());

    let exported = target.library().unwrap();
    let mut titles: Vec<&str> = exported.tracks.iter().map(|t| t.title.as_str()).collect();
    let mut want: Vec<&str> = in_scope.iter().filter(|t| present(t)).map(|t| t.title.as_str()).collect();
    titles.sort();
    want.sort();
    assert_eq!(titles, want);
    for t in &exported.tracks {
        let i: usize = t.title.strip_prefix("Track ").unwrap().parse().unwrap();
        assert_eq!(
            std::fs::read(target.path(&paths::key(&t.file_path))).unwrap(),
            format!("audio of track {i}").into_bytes()
        );
        if !t.analyze_path.is_empty() {
            let dat = std::fs::read(target.path(&paths::key(&t.analyze_path))).unwrap();
            assert_eq!(anlz::read_path(&dat).unwrap().as_deref(), Some(t.file_path.as_str()));
        }
    }
    let title_of = |l: &Library, id: u32| l.track(id).unwrap().title.clone();
    for p in &shown {
        let path = lib.playlist_path(p.id);
        let got = exported.find_playlist(&path).unwrap_or_else(|| panic!("{path} wasn't exported"));
        let want: Vec<String> =
            p.track_ids.iter().filter(|id| here[**id as usize - 1]).map(|id| title_of(lib, *id)).collect();
        assert_eq!(got.track_ids.iter().map(|id| title_of(&exported, *id)).collect::<Vec<_>>(), want);
    }
    assert_eq!(exported.playlists.iter().filter(|p| !p.is_folder).count(), shown.len());
    assert_eq!(record(&target).unwrap().unwrap().playlists, chosen);

    let again = plan(&collection, &cloud, &target, &CollectionExportOptions::default(), true, &Ctx::silent()).unwrap();
    assert!(again.copies.is_empty() && again.deletes.is_empty(), "{:?} {:?}", again.copies, again.deletes);
    assert_eq!(again.playlists, chosen, "the last selection");
}

/// What a target can hold before an export, and how the export takes it: nothing (it's made), a
/// library not exported from the collection or the DJ's own files (refused unless replacing,
/// then kept in an undo copy first), or an earlier export a player wrote to or whose OneLibrary can't be
/// read (saved in the vault first, refused without one). A plan with no room is refused; the
/// collection's artwork and what Cloud Library Sync hasn't brought yet are said.
#[hegel::test(test_cases = 2)]
fn prop_an_export_takes_what_the_target_holds_as_it_should(tc: hegel::TestCase) {
    for variant in 0..5 {
        an_export_takes_what_the_target_holds_as_it_should_with(&tc, variant);
    }
}

/// One case of [`prop_an_export_takes_what_the_target_holds_as_it_should`], `variant` choosing what's drawn.
#[hegel::test_helper]
fn an_export_takes_what_the_target_holds_as_it_should_with(tc: &hegel::TestCase, variant: u8) {
    use hegel::generators as gs;
    let pc = Computer::new();
    let mut target = pc.folder("Stick");
    let before = variant;
    match before {
        0 => {}
        1 => {
            std::fs::remove_dir(target.root()).unwrap();
            copy_dir(
                &Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rekordcrate/demo_tracks"),
                target.root(),
            );
            target = Device::open(target.root()).unwrap();
        }
        2 => {
            std::fs::create_dir_all(target.path("Contents/Mine")).unwrap();
            std::fs::write(target.path("Contents/Mine/demo.mp3"), b"mine").unwrap();
        }
        3 => {
            pc.export(&mut target, &CollectionExportOptions::default());
            let lib = target.library().unwrap();
            let dat = target.path(&paths::key(&lib.tracks[0].analyze_path));
            let mut bytes = std::fs::read(&dat).unwrap();
            bytes.push(0);
            std::fs::write(&dat, bytes).unwrap();
        }
        _ => {
            pc.export(&mut target, &CollectionExportOptions::default());
            std::fs::write(target.path(paths::LIBRARY_PLUS_DB), b"not a database").unwrap();
        }
    }
    let replace = tc.draw(gs::booleans());
    let vault =
        tc.draw(gs::booleans()).then(|| crate::vault::Vault::open_or_init(pc.dir.path().join("vault")).unwrap());
    let mut collection = pc.collection();
    let syncing = tc.draw(gs::booleans());
    if syncing {
        collection.synced_sizes.insert("/pioneer/usbanlz/p016/0000875e/anlz0000.ext".into(), 1);
    }
    let opts = CollectionExportOptions { replace, ..Default::default() };
    // Every file below the target and its contents, but for locallibrary's own (its scan index).
    let files = |root: &Path| -> Vec<(PathBuf, Vec<u8>)> {
        walkdir::WalkDir::new(root)
            .sort_by_file_name()
            .into_iter()
            .filter_entry(|e| e.file_name() != paths::STATE_DIR)
            .flatten()
            .filter(|e| e.file_type().is_file())
            .map(|e| (e.path().to_path_buf(), std::fs::read(e.path()).unwrap()))
            .collect()
    };
    let files_before = files(target.root());
    let planned = plan(&collection, &pc.cloud(), &target, &opts, true, &Ctx::silent());
    let not_ours = matches!(before, 1 | 2);
    let planned = match planned {
        Err(e) => {
            assert!(not_ours && !replace, "{e}");
            assert_eq!(e.reason(), Some(Reason::Exists), "{e}");
            let retry: Vec<_> = e.detail().actions.iter().map(|a| a.params.get("replace").cloned()).collect();
            assert_eq!(retry, [Some(serde_json::json!(true))]);
            return;
        }
        Ok(p) => p,
    };
    assert!(!not_ours || replace, "planned over what isn't the collection's export");
    assert_eq!(planned.replaces_export, not_ours);
    assert_eq!(planned.syncing.is_empty(), !syncing);
    assert_eq!(
        planned.warnings.iter().any(|w| w.contains("hasn't finished bringing")),
        syncing,
        "{:?}",
        planned.warnings
    );
    assert_eq!(planned.unsaved.is_some(), matches!(before, 3 | 4), "{:?}", planned.unsaved);

    let mut full = planned.clone();
    full.fits = false;
    assert!(matches!(apply(&full, &mut target, vault.as_ref(), &Ctx::silent()), Err(Error::NoSpace { .. })));
    match apply(&planned, &mut target, vault.as_ref(), &Ctx::silent()) {
        Err(e) => {
            assert!(planned.unsaved.is_some() && vault.is_none(), "{e}");
            assert_eq!(e.reason(), Some(Reason::NotSaved), "{e}");
            let methods: Vec<_> = e.detail().actions.iter().map(|a| a.method.clone()).collect();
            assert_eq!(methods, [Some("pull.apply".to_string())]);
            assert!(files(target.root()) == files_before, "refused, it leaves the target alone");
        }
        Ok(report) => {
            assert_eq!(report.saved.is_some(), planned.unsaved.is_some());
            assert_eq!(report.undo_copy.is_some(), before != 0 && before != 2, "{report:?}");
            let lib = target.library().unwrap();
            let t = lib.tracks.iter().find(|t| t.title == "One More Time").unwrap();
            let art = t.artwork_path.as_deref().expect("its artwork");
            assert_eq!(std::fs::read(target.path(&paths::key(art))).unwrap(), b"jpeg");
            assert_eq!(std::fs::read(target.path(&medium_variant(&paths::key(art)))).unwrap(), b"medium jpeg");
            assert!(!target.path("Contents/Mine/demo.mp3").exists(), "the DJ's files go when replacing");
        }
    }
}

/// What an export plan says it leaves out and needs: analysis files that aren't rekordbox's
/// (drawn among a track's) are left behind with a warning, the track keeping the ones that read;
/// an image two tracks share is copied once; a library it replaces is said; `all` exports every
/// playlist whatever was chosen; and an export too big for the drive says so and is refused
/// when applied, the drive left as it was.
#[hegel::test(test_cases = 6)]
fn prop_an_export_plan_says_what_it_leaves_out_and_what_it_needs(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let pc = Computer::new();
    let anlz = pc.dir.path().join("rekordbox/share/PIONEER/USBANLZ/P016/0000875E");
    let broken: Vec<&str> = tc.draw(gs::subsequences(&ANALYSIS_EXTENSIONS).min_size(1));
    for ext in &broken {
        let junk = tc.draw(gs::text().alphabet("xyz \u{0}é").max_size(40));
        std::fs::write(anlz.join(format!("ANLZ0000.{ext}")), format!("not an analysis file: {junk}")).unwrap();
    }
    let mut collection = pc.collection();
    let image = collection.library.track(84935471).unwrap().artwork_path.clone();
    let shared = tc.draw(gs::booleans());
    if shared {
        collection.library.tracks.iter_mut().find(|t| t.id == 205356547).unwrap().artwork_path = image.clone();
    }
    let root = pc.dir.path().join("Stick");
    copy_dir(&Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/rekordcrate/demo_tracks"), &root);
    let target = Device::open(&root).unwrap();
    let chosen = tc.draw(gs::sampled_from(vec![vec![], vec!["Shows".to_string()], vec!["Nowhere".to_string()]]));
    let opts = CollectionExportOptions { replace: true, all: true, playlists: chosen, ..Default::default() };
    let planned = plan(&collection, &pc.cloud(), &target, &opts, true, &Ctx::silent()).unwrap();
    assert!(!planned.is_noop(), "the databases are always rebuilt");
    assert!(planned.playlists.is_empty(), "every playlist, whatever was chosen");
    assert_eq!(planned.unreadable, ["Daft Punk - One More Time"]);
    let says = |what: &str| planned.warnings.iter().any(|w| w.contains(what));
    assert!(says("1 track(s) have analysis files that can't be read (e.g. Daft Punk - One More Time)"));
    assert!(planned.replaces_export && says("holds a library or files the export replaces"), "{:?}", planned.warnings);
    let one = planned.library.tracks.iter().find(|t| t.title == "One More Time").unwrap();
    assert_eq!(one.analyze_path.is_empty(), broken.contains(&"DAT"), "{broken:?}: {}", one.analyze_path);
    let dir = one.file_path.clone();
    let analysis: Vec<&str> =
        planned.copies.iter().filter_map(|c| c.path.rsplit_once("/ANLZ0000.").map(|(_, ext)| ext)).collect();
    for ext in ANALYSIS_EXTENSIONS {
        assert_eq!(analysis.contains(&ext), !broken.contains(&ext), "{dir}: {ext} of {analysis:?}");
    }
    let images: Vec<&Option<String>> = planned.library.tracks.iter().map(|t| &t.artwork_path).collect();
    let art_copies = planned.copies.iter().filter(|c| c.path.starts_with("PIONEER/Artwork/")).count();
    assert_eq!(art_copies, 2, "the image and its larger copy, once: {:?}", planned.copies);
    if shared {
        assert!(images[0].is_some() && images[0] == images[1], "{images:?}");
    }

    {
        // Audio far bigger than the drive (sparse, and under ext4's 16 TiB, the most a file holds).
        let audio = pc.dir.path().join("Music/One More Time.mp3");
        let big = 2 * crate::fsutil::available_space(pc.dir.path()).unwrap() + (1 << 30);
        crate::testing::sparse(&audio, big).unwrap();
        let mut folder = pc.folder("Small");
        let planned =
            plan(&collection, &pc.cloud(), &folder, &CollectionExportOptions::default(), true, &Ctx::silent()).unwrap();
        assert!(!planned.fits && planned.needed_bytes > big, "{planned:?}");
        assert!(planned.warnings.iter().any(|w| w.starts_with("the export needs about")), "{:?}", planned.warnings);
        assert!(matches!(apply(&planned, &mut folder, None, &Ctx::silent()), Err(Error::NoSpace { .. })));
        assert_eq!(std::fs::read_dir(folder.root()).unwrap().count(), 0, "the drive is left as it was");
    }
}

/// Regression: the space check left out the online-only files an export downloads, which land on
/// the disk their cloud folder is on, so an export to a folder on that disk filled it part way.
/// They count when the cloud folder shares the target's disk, and not when it doesn't.
#[cfg(unix)]
#[test]
fn downloads_onto_the_targets_disk_count_in_its_space() {
    let dir = tempfile::tempdir().unwrap();
    let cloud = dir.path().join("Dropbox/track.mp3");
    let target = dir.path().join("rekordbox-export");
    let source = |path: &Path| export_write::Source {
        path: path.to_path_buf(),
        size: 700,
        mtime: 0,
        audio_path: None,
        shift_ms: 0,
        force: false,
        hash: None,
    };
    let copy = FileCopy { path: "Contents/track.mp3".into(), size: 700 };
    for (from, free, here) in [(&cloud, 1000, true), (&cloud, 1300, true), (&PathBuf::from("/dev/null"), 1000, false)] {
        let mut written = Planned { needed_bytes: 600, free_space: Some(free), ..Default::default() };
        written.sources.insert(copy.path.clone(), source(from));
        let (downloaded, needed, fits) = space(&written, &[&copy], &target);
        let want = if here { 700 } else { 0 };
        assert_eq!((downloaded, needed), (want, 600 + want), "{}", from.display());
        assert_eq!(fits, 600 + want <= free, "{} with {free} free", from.display());
    }
}

/// A new file is written under its own name, so a crash can leave part of one there. The drive is
/// marked as being written, and the next export writes that file again, even if what's there
/// happens to look finished: as long as its source, written moments ago, and with its size.
#[test]
fn an_export_cut_off_part_way_through_a_new_file_writes_it_again() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let (plan_made, _) = pc.export(&mut target, &CollectionExportOptions::default());
    let key = "Contents/Daft Punk/Discovery/One More Time.mp3";
    assert!(plan_made.copies.iter().any(|c| c.path == key));

    let source = pc.dir.path().join("Music/One More Time.mp3");
    fsutil::set_mtime(&source, loclib_model::timestamp::now().timestamp()).unwrap();
    target.begin(LineageOp::Export, "export rekordbox's collection", None).unwrap();
    std::fs::write(target.path(key), b"one more ????").unwrap();
    fsutil::set_mtime(&target.path(key), loclib_model::timestamp::now().timestamp()).unwrap();
    // Nothing says it's unsettled but the mark: a crash can lose the drive's hash cache too.
    std::fs::remove_file(target.state_dir().join("index.json")).unwrap();

    let (again, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert!(again.copies.iter().any(|c| c.path == key), "{:?}", again.copies);
    assert_eq!(std::fs::read(target.path(key)).unwrap(), b"one more time");
}

/// Recovery must not keep a file just because it matches today's source: the interrupted
/// write may have noted a different size or time, so begin removes that file.
#[hegel::test(test_cases = 4)]
#[hegel::explicit_test_case(size_changed = true)]
#[hegel::explicit_test_case(size_changed = false)]
fn prop_an_export_recopies_an_unfinished_file_matching_the_current_source(tc: hegel::TestCase) {
    let size_changed = tc.draw(hegel::generators::booleans());
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let key = "Contents/Daft Punk/Discovery/One More Time.mp3";
    let source = pc.dir.path().join("Music/One More Time.mp3");
    let time = 1_600_000_000;
    fsutil::set_mtime(&source, time).unwrap();
    target.begin(LineageOp::Export, "interrupted export", None).unwrap();
    let (size, noted_time) = if size_changed { (14, time) } else { (13, time - 10) };
    crate::writing::note(&target, [(key.to_string(), size, noted_time)].into_iter()).unwrap();
    std::fs::create_dir_all(target.path(key).parent().unwrap()).unwrap();
    std::fs::write(target.path(key), b"one more ????").unwrap();
    fsutil::set_mtime(&target.path(key), time).unwrap();
    assert_eq!(crate::writing::unfinished(&target), [key]);

    let (again, _) = pc.export(&mut target, &CollectionExportOptions::default());
    for library in [target.library().unwrap(), target.library_plus().unwrap().library().unwrap()] {
        for track in library.tracks {
            assert!(target.path(&paths::key(&track.file_path)).is_file(), "missing {}", track.file_path);
        }
    }
    assert_eq!(std::fs::read(target.path(key)).unwrap(), b"one more time");
    assert!(again.copies.iter().any(|c| c.path == key));
}

/// The progress bar fills: every file copied counts its bytes, an analysis file with its new path
/// as much as audio.
#[test]
fn an_export_reports_every_byte_it_copies() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let planned = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    let copied = std::sync::atomic::AtomicU64::new(0);
    let progress = |e: &Event| {
        if let Event::Bytes { phase: Phase::Copy, bytes } = e {
            copied.fetch_add(*bytes, std::sync::atomic::Ordering::Relaxed);
        }
    };
    apply(&planned, &mut target, None, &Ctx::new(&progress, Default::default())).unwrap();
    assert_eq!(copied.into_inner(), planned.copy_bytes);
}

/// An export stopped part way leaves no part-written file, and the next one finishes it.
#[test]
fn an_export_stopped_part_way_finishes_when_run_again() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    let planned = plan(&pc.collection(), &pc.cloud(), &target, &Default::default(), true, &Ctx::silent()).unwrap();
    let cancel = crate::progress::CancelToken::new();
    let stop = cancel.clone();
    let progress = move |e: &Event| {
        if matches!(e, Event::Item { phase: Phase::Copy, .. }) {
            stop.cancel();
        }
    };
    let err = apply(&planned, &mut target, None, &Ctx::new(&progress, cancel)).unwrap_err();
    assert!(matches!(err, Error::Cancelled), "{err}");
    for c in &planned.copies {
        if let Ok(bytes) = std::fs::read(target.path(&c.path)) {
            assert_eq!(bytes.len() as u64, c.size, "{} is part written", c.path);
        }
    }
    let (_, report) = pc.export(&mut target, &CollectionExportOptions::default());
    assert_eq!(report.tracks, 2);
    for c in &planned.copies {
        assert_eq!(std::fs::metadata(target.path(&c.path)).unwrap().len(), c.size, "{}", c.path);
    }
}

/// With the vault set to make copy-on-write copies, a pull of a drive holding what the collection
/// does stores no second copy: the audio's object is a clone of the collection's file, on a volume
/// with clones, and the object keeps its bytes when that file is edited. A drive's file of the
/// same size with other bytes is stored as it is, and so is every file with the setting off (the
/// default). The pull says how many it made from the collection.
#[hegel::test(test_cases = 6)]
#[hegel::explicit_test_case(same = true, on = true)]
#[hegel::explicit_test_case(same = true, on = false)]
#[hegel::explicit_test_case(same = false, on = true)]
fn prop_a_pull_clones_the_collections_audio_into_the_vault_when_set_to(tc: hegel::TestCase) {
    let same = tc.draw(hegel::generators::booleans());
    let on = tc.draw(hegel::generators::booleans());
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    pc.export(&mut target, &CollectionExportOptions::default());
    // A real drive holds bytes of its own, where this folder would hold clones.
    let on_drive = target.path("Contents/Daft Punk/Discovery/One More Time.mp3");
    let (mut bytes, meta) = (std::fs::read(&on_drive).unwrap(), std::fs::metadata(&on_drive).unwrap());
    if !same {
        bytes[0] ^= 0x20;
    }
    std::fs::remove_file(&on_drive).unwrap();
    std::fs::write(&on_drive, &bytes).unwrap();
    fsutil::set_mtime(&on_drive, fsutil::mtime_secs(&meta)).unwrap();
    let vault = Vault::open_or_init(pc.dir.path().join("vault")).unwrap();
    crate::vault::prefs::VaultPrefs { copy_on_write: on, ..Default::default() }.save(&vault).unwrap();
    // SAFETY: nextest runs each test in a process of its own, and Hegel runs its cases in turn.
    unsafe { std::env::set_var(masterdb::PATH_ENV, pc.dir.path().join("rekordbox/master.db")) };
    let pulled = crate::sync::pull(&vault, &mut target, &PullOptions::default(), &Ctx::silent()).unwrap();
    unsafe { std::env::remove_var(masterdb::PATH_ENV) };
    assert!(pulled.imported_files > 0);
    assert_eq!(pulled.from_collection > 0, same && on, "{pulled:?}");

    let hash = Hash::of(&bytes);
    assert_eq!(std::fs::read(vault.object_path(&hash)).unwrap(), bytes);
    let music = pc.dir.path().join("Music/One More Time.mp3");
    #[cfg(target_os = "macos")]
    assert_eq!(
        volume_blocks(&vault.object_path(&hash)) == volume_blocks(&music),
        same && on,
        "a clone of the collection's file only when it holds the drive's bytes and the vault's set to"
    );
    std::fs::write(&music, b"ONE MORE TIME").unwrap();
    assert_eq!(std::fs::read(vault.object_path(&hash)).unwrap(), bytes);
}

/// A test's pull never opens the collection of the computer it runs on. Here that collection, at
/// rekordbox's own path below a made-up home, holds the drive's audio, so a pull that opened it
/// would clone the object from it.
#[cfg(target_os = "macos")]
#[test]
fn a_pull_under_test_leaves_this_computers_collection_alone() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    pc.export(&mut target, &CollectionExportOptions::default());
    let on_drive = target.path("Contents/Daft Punk/Discovery/One More Time.mp3");
    let (bytes, meta) = (std::fs::read(&on_drive).unwrap(), std::fs::metadata(&on_drive).unwrap());
    std::fs::remove_file(&on_drive).unwrap();
    std::fs::write(&on_drive, bytes).unwrap();
    fsutil::set_mtime(&on_drive, fsutil::mtime_secs(&meta)).unwrap();

    let home = pc.dir.path().join("home");
    let rekordbox = home.join("Library/Pioneer/rekordbox");
    std::fs::create_dir_all(&rekordbox).unwrap();
    std::fs::copy(pc.dir.path().join("rekordbox/master.db"), rekordbox.join("master.db")).unwrap();
    // SAFETY: nextest runs each test in a process of its own.
    unsafe {
        std::env::remove_var(masterdb::PATH_ENV);
        std::env::set_var("HOME", &home);
    }
    assert_eq!(masterdb::default_path(), None, "a release build would open rekordbox's own here");

    let vault = Vault::open_or_init(pc.dir.path().join("vault")).unwrap();
    crate::vault::prefs::VaultPrefs { copy_on_write: true, ..Default::default() }.save(&vault).unwrap();
    crate::sync::pull(&vault, &mut target, &PullOptions::default(), &Ctx::silent()).unwrap();
    let object = vault.object_path(&Hash::of(b"one more time"));
    let music = pc.dir.path().join("Music/One More Time.mp3");
    assert_ne!(volume_blocks(&object), volume_blocks(&music), "the pull opened this computer's collection");
}

/// Where the first byte of `path` is on its volume: a clone and its source share it.
#[cfg(target_os = "macos")]
fn volume_blocks(path: &Path) -> i64 {
    use std::os::fd::AsRawFd;
    #[repr(C, packed(4))]
    struct Log2Phys {
        flags: u32,
        contigbytes: i64,
        devoffset: i64,
    }
    const F_LOG2PHYS_EXT: i32 = 65;
    let file = std::fs::File::open(path).unwrap();
    file.sync_all().unwrap();
    let mut l = Log2Phys { flags: 0, contigbytes: 1, devoffset: 0 };
    // SAFETY: `l` outlives the call, which fills it in.
    assert_eq!(unsafe { libc::fcntl(file.as_raw_fd(), F_LOG2PHYS_EXT, &raw mut l) }, 0);
    l.devoffset
}

/// What a drawn library source track brings: nothing, a hot cue and a beat grid, a waveform ten
/// seconds longer than the track, or a cue whose name is too long to write.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Brings {
    Nothing,
    CueAndGrid,
    LongWaveform,
    UnwritableCue,
}

/// A plugin's library source exports its tracks as the host checked them: each audio file byte
/// for byte, analysis files made for those that bring cues, a beat grid or a waveform, and the
/// track left without them (with a warning) when its cues can't be written; the waveforms'
/// warnings are said once, with how many more. A track that wasn't checked, or whose file changed
/// size since (or that's gone), is refused. Exporting again copies nothing and keeps an undo copy of the
/// databases it replaces; another source's export is only replaced when asked; a damaged record
/// of the last export is refused, and a forgotten one is gone.
#[hegel::test(test_cases = 6)]
fn prop_a_library_source_exports_its_tracks_as_checked(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let music = dir.path().join("Music");
    std::fs::create_dir_all(&music).unwrap();
    let kinds: Vec<Brings> = tc.draw(
        gs::vecs(gs::sampled_from(vec![
            Brings::Nothing,
            Brings::CueAndGrid,
            Brings::LongWaveform,
            Brings::UnwritableCue,
        ]))
        .min_size(1)
        .max_size(4),
    );
    let mut library = Library::default();
    for (i, _) in kinds.iter().enumerate() {
        let file = music.join(format!("Track {i}.mp3"));
        std::fs::write(&file, format!("audio of track {i}")).unwrap();
        library.tracks.push(Track {
            id: i as u32 + 1,
            title: format!("Track {i}"),
            artist: "Artist".into(),
            duration_secs: 60,
            file_path: file.to_string_lossy().into_owned(),
            ..Default::default()
        });
    }
    library.playlists.push(crate::model::Playlist {
        id: 1,
        parent_id: None,
        name: "All".into(),
        is_folder: false,
        sort_order: 0,
        track_ids: library.tracks.iter().map(|t| t.id).collect(),
    });
    // Each track checked as it is, but for `off`'s size, and `skip` not at all.
    let checked = |skip: Option<u32>, off: Option<u32>| -> FxHashMap<u32, Checked> {
        let cue = |comment: String| CuePoint { hot_cue: Some(0), start_ms: 1000, comment, ..Default::default() };
        let beat = |beat_number, time_ms| Beat { beat_number, bpm: 120.0, time_ms };
        library
            .tracks
            .iter()
            .zip(&kinds)
            .filter(|(t, _)| Some(t.id) != skip)
            .map(|(t, kind)| {
                let meta = std::fs::metadata(&t.file_path).unwrap();
                let c = Checked {
                    size: meta.len() + u64::from(Some(t.id) == off),
                    mtime: fsutil::mtime_secs(&meta),
                    cues: match kind {
                        Brings::CueAndGrid => vec![cue("Drop".into())],
                        Brings::UnwritableCue => vec![cue("x".repeat(0x10001))],
                        _ => Vec::new(),
                    },
                    beats: (*kind == Brings::CueAndGrid).then(|| vec![beat(1, 500), beat(2, 1000)]),
                    waveform: (*kind == Brings::LongWaveform).then(|| Bands(vec![[1, 2, 3]; 150 * 70])),
                };
                (t.id, c)
            })
            .collect()
    };
    let source =
        |name: &str, skip, off| Collected::checked(name.into(), library.clone(), Vec::new(), checked(skip, off));
    let root = dir.path().join("Export");
    std::fs::create_dir_all(&root).unwrap();
    let mut target = Device::open(&root).unwrap();
    let opts = CollectionExportOptions::default();
    let some = tc.draw(gs::integers::<u32>().min_value(1).max_value(kinds.len() as u32));

    let unchecked = plan_from(&source("p:lib", Some(some), None), &target, &opts, true, &Ctx::silent()).unwrap_err();
    assert!(unchecked.to_string().contains("wasn't checked"), "{unchecked}");
    let changed = plan_from(&source("p:lib", None, Some(some)), &target, &opts, true, &Ctx::silent()).unwrap_err();
    assert!(changed.to_string().contains("changed while the export was planned"), "{changed}");

    let planned = plan_from(&source("p:lib", None, None), &target, &opts, true, &Ctx::silent()).unwrap();
    assert_eq!(planned.what(), "the library source p:lib");
    let shown = |k: Brings| -> Vec<String> {
        library.tracks.iter().zip(&kinds).filter(|(_, b)| **b == k).map(|(t, _)| t.display_name()).collect()
    };
    let unwritable = shown(Brings::UnwritableCue);
    assert_eq!(planned.unreadable.len(), unwritable.len(), "{:?}", planned.unreadable);
    let says = |what: &str| planned.warnings.iter().any(|w| w.contains(what));
    assert_eq!(says("have cues, beat grids or waveforms that can't be written"), !unwritable.is_empty());
    let long = shown(Brings::LongWaveform).len();
    assert_eq!(says("waveform is 70 s long, the track 60 s"), long > 0, "{:?}", planned.warnings);
    assert_eq!(says(&format!("(and {} more like it)", long.saturating_sub(1))), long > 1, "{:?}", planned.warnings);

    apply(&planned, &mut target, None, &Ctx::silent()).unwrap();
    let exported = target.library().unwrap();
    assert_eq!(exported.tracks.len(), kinds.len());
    for t in &exported.tracks {
        let i: usize = t.title.strip_prefix("Track ").unwrap().parse().unwrap();
        let audio = std::fs::read(target.path(&paths::key(&t.file_path))).unwrap();
        assert_eq!(audio, format!("audio of track {i}").into_bytes());
        let analysed = matches!(kinds[i], Brings::CueAndGrid | Brings::LongWaveform);
        assert_eq!(!t.analyze_path.is_empty(), analysed, "{kinds:?}: {t:?}");
        if kinds[i] == Brings::CueAndGrid {
            let dat = std::fs::read(target.path(&paths::key(&t.analyze_path))).unwrap();
            let ext = std::fs::read(target.path(&paths::key(&t.analyze_path.replace(".DAT", ".EXT")))).unwrap();
            let cues = anlz::read_cue_points(&dat, Some(&ext)).unwrap();
            assert_eq!(cues.iter().map(|c| (c.hot_cue, c.start_ms)).collect::<Vec<_>>(), [(Some(0), 1000)]);
        }
    }

    let again = plan_from(&source("p:lib", None, None), &target, &opts, true, &Ctx::silent()).unwrap();
    assert!(again.copies.is_empty() && again.deletes.is_empty(), "{:?} {:?}", again.copies, again.deletes);
    let report = apply(&again, &mut target, None, &Ctx::silent()).unwrap();
    assert!(report.undo_copy.is_some(), "the databases it replaces are in an undo copy");
    assert_eq!(target.library().unwrap().tracks.len(), kinds.len());
    let other = plan_from(&source("p:other", None, None), &target, &opts, true, &Ctx::silent()).unwrap_err();
    assert_eq!(other.reason(), Some(Reason::Exists), "{other}");
    assert!(other.to_string().contains("a library that wasn't built from p:other"), "{other}");
    let replace = CollectionExportOptions { replace: true, ..Default::default() };
    assert!(
        plan_from(&source("p:other", None, None), &target, &replace, true, &Ctx::silent()).unwrap().replaces_export
    );

    let token = crate::progress::CancelToken::new();
    token.cancel();
    let cancelled = Ctx::new(&crate::progress::NoProgress, token);
    let e = plan_from(&source("p:lib", None, None), &target, &opts, true, &cancelled).unwrap_err();
    assert!(matches!(e, Error::Cancelled), "{e}");
    std::fs::write(target.state_dir().join(RECORD_FILE), b"not json").unwrap();
    assert!(record(&target).is_err(), "a damaged record");
    assert!(plan_from(&source("p:lib", None, None), &target, &opts, true, &Ctx::silent()).is_err(), "a damaged record");
    forget(&target).unwrap();
    assert!(record(&target).unwrap().is_none(), "forgotten");
    forget(&target).unwrap();
    let checked_before = source("p:lib", None, None);
    std::fs::remove_file(&library.tracks[some as usize - 1].file_path).unwrap();
    let gone = plan_from(&checked_before, &target, &opts, true, &Ctx::silent());
    assert!(gone.is_err(), "a checked file that's gone");
}

/// An intelligent playlist (drawn rules, matching all or any) exports holding just the tracks
/// here its rules match, and gets a smart rule exactly when a filter can say them; one whose
/// rules can't be read or evaluated stays behind, and the plan says which. Chosen playlists
/// leave out one that isn't among them, and exporting again keeps its smart rule. A track's
/// image gets its key with the image's extension (`.jpg` when it has none), and its larger copy
/// goes too only when there is one.
#[hegel::test(test_cases = 12)]
fn prop_intelligent_playlists_export_what_their_rules_match(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let conditions: Vec<&str> = tc.draw(
        gs::vecs(gs::sampled_from(vec![
            r#"PropertyName="genre" Operator="8" ValueLeft="house""#,
            r#"PropertyName="genre" Operator="8" ValueLeft="techno""#,
            r#"PropertyName="myTag" Operator="8" ValueLeft="201""#,
            r#"PropertyName="myTag" Operator="9" ValueLeft="101""#,
            r#"PropertyName="artist" Operator="10" ValueLeft="floor""#,
            r#"PropertyName="bpm" Operator="3" ValueLeft="12500""#,
            r#"PropertyName="dateCreated" Operator="1" ValueLeft="2024-01-01""#,
        ]))
        .max_size(3),
    );
    let any = tc.draw(gs::booleans());
    let xml = format!(
        r#"<NODE Id="1" LogicalOperator="{}" AutomaticUpdate="1">{}</NODE>"#,
        if any { 2 } else { 1 },
        conditions.iter().map(|c| format!(r#"<CONDITION {c} ValueUnit="" ValueRight=""/>"#)).collect::<String>()
    );
    // One More Time's image, with its larger copy or not, named with an extension or not.
    let image = tc.draw(gs::sampled_from(vec!["a1.jpg", "art"]));
    let medium = tc.draw(gs::booleans());
    let pc = Computer::with(&format!(
        "UPDATE djmdPlaylist SET SmartList = '{xml}' WHERE ID = '12';
         UPDATE djmdContent SET ImagePath = '/PIONEER/Artwork/00001/{image}' WHERE ID = '84935471';"
    ));
    let art = pc.dir.path().join("rekordbox/share/PIONEER/Artwork/00001");
    std::fs::remove_file(art.join("a1_m.jpg")).unwrap();
    std::fs::write(art.join(image), b"jpeg").unwrap();
    if medium {
        std::fs::write(art.join(medium_variant(image)), b"medium jpeg").unwrap();
    }
    let mut collection = pc.collection();
    // Now and then its rules can't be read at all.
    if tc.draw(gs::booleans()) {
        collection.smart_lists.remove(&12);
    }
    let list = collection.smart_lists.get(&12).cloned();
    let playlists = tc.draw(gs::sampled_from(vec![vec![], vec!["Recent".to_string()], vec!["Shows".to_string()]]));
    let opts = CollectionExportOptions { playlists: playlists.clone(), ..Default::default() };
    let mut target = pc.folder("Export");
    let planned = plan(&collection, &pc.cloud(), &target, &opts, true, &Ctx::silent()).unwrap();
    let says = |what: &str| planned.warnings.iter().any(|w| w.contains(what));
    let kept = playlists.is_empty() || playlists == ["Recent"];
    let evaluable = list.as_ref().is_some_and(|l| l.unevaluable().is_none());
    let filter = list.as_ref().and_then(|l| l.filter().ok()).filter(|_| kept && evaluable);
    assert_eq!(says("Recent: "), kept && filter.is_none(), "{xml}: {:?}", planned.warnings);
    assert_eq!(says("aren't exported, as their rules can't be evaluated"), kept && !evaluable);
    assert_eq!(says("Recent: its rules can't be read"), kept && list.is_none());
    // Unless it's left out, with the playlists that hold it.
    if let Some(one) = planned.library.tracks.iter().find(|t| t.title == "One More Time") {
        assert_eq!(one.artwork_path.as_deref(), Some("/PIONEER/Artwork/00001/a1.jpg"), "{image}");
        let medium_copied = planned.copies.iter().any(|c| c.path == "PIONEER/Artwork/00001/a1_m.jpg");
        assert_eq!(medium_copied, medium, "{image}: {:?}", planned.copies);
    }
    let recent = planned.library.find_playlist("Recent");
    assert_eq!(recent.is_some(), kept && evaluable, "{xml}");
    let tags = TagsByTrack::from_collection(&collection.tags, &collection.library);
    let today = chrono::Local::now().date_naive();
    if let (Some(recent), Some(list)) = (recent, &list) {
        let held: Vec<&str> =
            recent.track_ids.iter().map(|id| planned.library.track(*id).unwrap().title.as_str()).collect();
        let want: Vec<&str> = collection
            .library
            .tracks
            .iter()
            .filter(|t| t.title != "Only Here")
            .filter(|t| list.matches(t, tags.of(t), today))
            .map(|t| t.title.as_str())
            .collect();
        let mut held_sorted = held.clone();
        let mut want_sorted = want.clone();
        held_sorted.sort();
        want_sorted.sort();
        assert_eq!(held_sorted, want_sorted, "{xml}");
    }
    let rules: Vec<(&str, &str)> = planned.smart.iter().map(|s| (s.path.as_str(), s.filter.as_str())).collect();
    assert_eq!(rules, filter.as_deref().map(|f| ("Recent", f)).into_iter().collect::<Vec<_>>(), "{xml}");
    assert_eq!(says("exported as the tracks they hold now"), kept && evaluable && filter.is_none());

    apply(&planned, &mut target, None, &Ctx::silent()).unwrap();
    let again = plan(&collection, &pc.cloud(), &target, &opts, true, &Ctx::silent()).unwrap();
    assert!(again.smart_gone.is_empty(), "{:?}", again.smart_gone);
    assert_eq!(again.smart.len(), planned.smart.len());
}

/// The space an export needs is its copies' and, for online-only files whose cloud folder shares
/// the target's disk, theirs too; it fits when that's no more than what's free, or when nothing
/// says what's free.
#[cfg(unix)]
#[hegel::test(test_cases = 50)]
fn prop_downloads_count_in_the_space_only_on_the_targets_disk(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let dir = tempfile::tempdir().unwrap();
    let target = dir.path().join("rekordbox-export");
    let needed = tc.draw(gs::integers::<u64>().max_value(1 << 40));
    let free = tc.draw(gs::optional(gs::integers::<u64>().max_value(1 << 41)));
    let mut written = Planned { needed_bytes: needed, free_space: free, ..Default::default() };
    let mut copies = Vec::new();
    let mut here = 0;
    for i in 0..tc.draw(gs::integers::<usize>().max_value(3)) {
        let size = tc.draw(gs::integers::<u64>().max_value(1 << 39));
        let same_disk = tc.draw(gs::booleans());
        let from = if same_disk { dir.path().join(format!("Dropbox/{i}.mp3")) } else { PathBuf::from("/dev/null") };
        here += if same_disk { size } else { 0 };
        let copy = FileCopy { path: format!("Contents/{i}.mp3"), size };
        written.sources.insert(copy.path.clone(), export_write::Source::file(from, size, 0));
        copies.push(copy);
    }
    let downloads: Vec<&FileCopy> = copies.iter().collect();
    let (downloaded, total, fits) = space(&written, &downloads, &target);
    assert_eq!((downloaded, total), (here, needed + here));
    assert_eq!(fits, free.is_none_or(|f| needed + here <= f));
}

/// A queue arranged in the player goes on as one playlist of its own, in its order and in the
/// folders its path names, with only its tracks; exporting again writes it again.
#[test]
fn a_queue_exports_as_its_own_playlist_and_is_remembered() {
    let pc = Computer::new();
    let mut target = pc.folder("Export");
    // Never Grow Old, then One More Time, queued twice; and a track the collection no longer has.
    let queue = QueueExport { playlist: "Sets/Friday".into(), tracks: vec![205356547, 84935471, 205356547, 99] };
    let opts = CollectionExportOptions { queue: Some(queue.clone()), ..Default::default() };
    let (plan, report) = pc.export(&mut target, &opts);
    assert_eq!((plan.tracks, report.playlists), (2, 1));
    assert_eq!(plan.playlists, ["Sets/Friday"]);
    assert!(plan.warnings.iter().any(|w| w.contains("1 queued track(s)")), "{:?}", plan.warnings);
    let lib = target.library().unwrap();
    assert!(lib.find_playlist("Shows/Friday").is_none(), "the collection's playlists stay behind");
    let set = lib.find_playlist("Sets/Friday").unwrap();
    let titles: Vec<&str> =
        (set.track_ids.iter()).map(|id| lib.tracks.iter().find(|t| t.id == *id).unwrap().title.as_str()).collect();
    assert_eq!(titles, ["Never Grow Old", "One More Time"]);
    assert_eq!(record(&target).unwrap().unwrap().queue, Some(queue));
    let (again, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert_eq!(again.playlists, ["Sets/Friday"], "the last queue");
    let (all, _) = pc.export(&mut target, &CollectionExportOptions { all: true, ..Default::default() });
    assert!(all.queue.is_none() && all.playlists.is_empty(), "all brings the collection back");
}

#[test]
fn a_queue_is_exported_on_its_own() {
    let pc = Computer::new();
    let target = pc.folder("Export");
    let q = |playlist: &str, tracks: Vec<u32>| Some(QueueExport { playlist: playlist.into(), tracks });
    let err = plan_err(
        &pc,
        &target,
        &CollectionExportOptions { queue: q("Set", vec![84935471]), all: true, ..Default::default() },
    );
    assert!(err.to_string().contains("on its own"), "{err}");
    let err = plan_err(&pc, &target, &CollectionExportOptions { queue: q("Set", vec![99]), ..Default::default() });
    assert!(err.to_string().contains("none of the queue's tracks"), "{err}");
    let err =
        plan_err(&pc, &target, &CollectionExportOptions { queue: q(" / ", vec![84935471]), ..Default::default() });
    assert!(err.to_string().contains("needs a name"), "{err}");
}

/// A queue added to a drive that has a library, as rekordbox's Export playlist adds one: only the
/// tracks it lacks are copied, those it has are used as they are, and the rest of its export
/// stays.
#[test]
fn a_queue_added_to_a_drive_copies_only_the_tracks_it_lacks() {
    let pc = Computer::new();
    let mut target = pc.folder("Stick");
    // The drive has One More Time, in the playlist Sets/Early.
    let early = QueueExport { playlist: "Sets/Early".into(), tracks: vec![84935471] };
    pc.export(&mut target, &CollectionExportOptions { queue: Some(early), ..Default::default() });
    let before = target.library().unwrap();
    let omt = before.tracks.iter().find(|t| t.title == "One More Time").unwrap().file_path.clone();

    let late = QueueExport { playlist: "Sets/Late".into(), tracks: vec![205356547, 84935471] };
    let planned = crate::api::queue_planned(&pc.collection(), &pc.cloud(), &target, late, &Ctx::silent()).unwrap();
    assert_eq!((planned.new_tracks.len(), planned.matched_tracks), (1, 1), "Never Grow Old is copied");
    assert!(AnyPlanned::summary(&planned)[1].contains("1 already on it"), "{:?}", AnyPlanned::summary(&planned));
    planned.apply(None, &Ctx::silent()).unwrap();

    let lib = Device::open(target.root()).unwrap().library().unwrap();
    assert_eq!(lib.tracks.len(), 2, "One More Time isn't there twice");
    assert_eq!(lib.find_playlist("Sets/Early").unwrap().track_ids.len(), 1, "what it had stays");
    let set = lib.find_playlist("Sets/Late").unwrap();
    let paths: Vec<&str> =
        set.track_ids.iter().map(|id| lib.tracks.iter().find(|t| t.id == *id).unwrap().file_path.as_str()).collect();
    assert_eq!(paths.len(), 2);
    assert_eq!(paths[1], omt, "the drive's own copy, in the queue's order");
    assert!(std::fs::read(target.path(&paths::key(paths[0]))).unwrap() == b"never grow old");

    // Adding it again copies nothing.
    let again = QueueExport { playlist: "Sets/Late".into(), tracks: vec![205356547, 84935471] };
    let planned = crate::api::queue_planned(&pc.collection(), &pc.cloud(), &target, again, &Ctx::silent()).unwrap();
    assert!(planned.new_tracks.is_empty() && planned.is_noop(), "{:?}", AnyPlanned::summary(&planned));
}

/// Adding a queue asks for one, and for it alone: not with playlists or the whole collection.
#[test]
fn adding_a_queue_needs_a_queue_and_nothing_else_chosen() {
    let req = |options| crate::api::CollectionExportRequest {
        collection: crate::api::CollectionRef { db: None, key: None },
        drive: "/nowhere".into(),
        options,
    };
    let refused = |options| crate::api::collection_queue_plan(&req(options), &Ctx::silent()).err().unwrap().to_string();
    assert!(refused(CollectionExportOptions::default()).contains("there's no queue to add"));
    let queue = Some(QueueExport { playlist: "Sets/Late".into(), tracks: vec![1] });
    let with_playlists =
        CollectionExportOptions { queue: queue.clone(), playlists: vec!["Shows/Friday".into()], ..Default::default() };
    assert!(refused(with_playlists).contains("without playlists or all"));
    assert!(
        refused(CollectionExportOptions { queue, all: true, ..Default::default() })
            .contains("without playlists or all")
    );
}

mod props;

/// One More Time's cues on `target` (hot cue, start, end, name), read from its analysis files.
fn exported_cues(target: &Device) -> Vec<(Option<u8>, u32, Option<u32>, String)> {
    let lib = Device::open(target.root()).unwrap().library().unwrap();
    let t = lib.tracks.iter().find(|t| t.title == "One More Time").unwrap();
    let dat = std::fs::read(target.path(&paths::key(&t.analyze_path))).unwrap();
    let ext = std::fs::read(target.path(&paths::key(&t.analyze_path.replace(".DAT", ".EXT")))).unwrap();
    assert_eq!(anlz::read_path(&dat).unwrap().as_deref(), Some(t.file_path.as_str()));
    assert_eq!(anlz::read_path(&ext).unwrap().as_deref(), Some(t.file_path.as_str()));
    cues_in(&dat, Some(&ext))
}

/// The cues in a `.DAT` (and its `.EXT`), sorted: hot cue, start, end, name.
fn cues_in(dat: &[u8], ext: Option<&[u8]>) -> Vec<(Option<u8>, u32, Option<u32>, String)> {
    let mut cues: Vec<_> = (anlz::read_cue_points(dat, ext).unwrap().into_iter())
        .map(|c| (c.hot_cue, c.start_ms, c.end_ms, c.comment))
        .collect();
    cues.sort();
    cues
}

/// The cues the sample collection has for One More Time (`djmdCue`).
fn collection_cues() -> Vec<(Option<u8>, u32, Option<u32>, String)> {
    vec![
        (None, 500, None, String::new()),
        (Some(0), 1000, None, "Drop".into()),
        (Some(1), 2000, Some(4000), "Loop".into()),
    ]
}

/// rekordbox's own analysis files hold no cues (it keeps them in `master.db`), so an export
/// writes the collection's cues into them: the drive's files and databases have every one.
#[test]
fn an_export_writes_the_collections_cues_into_the_analysis_files() {
    let pc = Computer::new().without_share_cues();
    let mut target = pc.folder("Export");
    let (plan, report) = pc.export(&mut target, &CollectionExportOptions::default());
    assert!(!plan.warnings.iter().any(|w| w.contains("cues")), "{:?}", plan.warnings);
    assert_eq!(exported_cues(&target), collection_cues());
    assert_eq!(report.cues, 3, "OneLibrary's cue rows");
    let lib = target.library().unwrap();
    let t = lib.tracks.iter().find(|t| t.title == "One More Time").unwrap();
    let hot_a = anlz::load_grid(&target, t).cues.into_iter().find(|c| c.hot_cue == Some(0)).unwrap();
    assert_eq!(hot_a.color, anlz::hot_cue_palette(1), "its color, as master.db has it");

    // Exporting again copies nothing: the files written are the ones there.
    let again = plan_from(
        &Collected::rekordbox(&pc.collection(), &pc.cloud()),
        &target,
        &Default::default(),
        true,
        &Ctx::silent(),
    )
    .unwrap();
    assert!(again.written.copies.is_empty(), "{:?}", again.written.copies);
}

/// The player's queue, added to a drive, brings its tracks' cues from the collection too.
#[test]
fn a_queue_added_to_a_drive_brings_its_cues() {
    let pc = Computer::new().without_share_cues();
    let mut target = pc.folder("Drive");
    let first = QueueExport { playlist: "Sets/Early".into(), tracks: vec![205356547] };
    pc.export(&mut target, &CollectionExportOptions { queue: Some(first), ..Default::default() });
    let late = QueueExport { playlist: "Sets/Late".into(), tracks: vec![84935471] };
    let planned = crate::api::queue_planned(&pc.collection(), &pc.cloud(), &target, late, &Ctx::silent()).unwrap();
    planned.apply(None, &Ctx::silent()).unwrap();
    assert_eq!(exported_cues(&target), collection_cues());
}

/// A track whose cues can't be written into its analysis files (a name longer than they hold)
/// is exported with its files as they are, saying so.
#[test]
fn cues_that_cant_be_written_leave_the_files_as_they_are_saying_so() {
    let long = "x".repeat(anlz::MAX_COMMENT + 1);
    let pc = Computer::with(&format!("UPDATE djmdCue SET Comment = '{long}' WHERE ID = 'c1';")).without_share_cues();
    let mut target = pc.folder("Export");
    let (plan, _) = pc.export(&mut target, &CollectionExportOptions::default());
    let said: Vec<_> = plan.warnings.iter().filter(|w| w.contains("One More Time: its cues aren't exported")).collect();
    assert_eq!(said.len(), 1, "{:?}", plan.warnings);
    assert!(!said[0].contains("more like it"), "one line for the track, not one a file: {}", said[0]);
    assert!(exported_cues(&target).is_empty(), "the files as rekordbox has them");
}

/// A track whose `share` folder has a `.DAT` and no `.EXT` (Cloud Library Sync hasn't brought it
/// yet) has every cue written into its `.DAT`, hot cues D-H too, since no `.EXT` goes to hold them.
#[test]
fn a_dat_with_no_ext_beside_it_gets_every_cue() {
    let hot_d = "INSERT INTO djmdCue (ID, ContentID, InMsec, OutMsec, Kind, ColorTableIndex, Comment) VALUES
                     ('c9', '84935471', 3000, -1, 5, 0, 'D');";
    let pc = Computer::with(hot_d).without_share_cues();
    std::fs::remove_file(pc.dir.path().join("rekordbox/share/PIONEER/USBANLZ/P016/0000875E/ANLZ0000.EXT")).unwrap();
    let mut target = pc.folder("Export");
    let (plan, _) = pc.export(&mut target, &CollectionExportOptions::default());
    assert!(!plan.warnings.iter().any(|w| w.contains("cues")), "{:?}", plan.warnings);
    let lib = target.library().unwrap();
    let t = lib.tracks.iter().find(|t| t.title == "One More Time").unwrap();
    assert!(!target.path(&paths::key(&t.analyze_path.replace(".DAT", ".EXT"))).exists());
    let dat = std::fs::read(target.path(&paths::key(&t.analyze_path))).unwrap();
    // A `.DAT`'s cue list has no names: only an `.EXT` holds them.
    let times = |cues: Vec<(Option<u8>, u32, Option<u32>, String)>| {
        cues.into_iter().map(|(hot, start, end, _)| (hot, start, end)).collect::<Vec<_>>()
    };
    let mut wanted = collection_cues();
    wanted.push((Some(3), 3000, None, "D".into()));
    wanted.sort();
    assert_eq!(times(cues_in(&dat, None)), times(wanted));
}
