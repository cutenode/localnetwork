//! Going back to before a change by its id: every file it or a later change touched is as it was,
//! from the undo copy nearest it, and what can't be put back so is refused before anything is written.

use crate::common::{self, apply, media::png, path};

use std::fs;
use std::path::{Path, PathBuf};

use base64::prelude::*;
use hegel::TestCase;
use hegel::generators as gs;
use indexmap::IndexMap;
use locallibrary::api::{self, UndoRequest};
use locallibrary::artwork::ImageSource;
use locallibrary::cue_edit::{CuePosition, SetCue};
use locallibrary::device::{Device, LineageOp};
use locallibrary::edit::Edit;
use locallibrary::error::Reason;
use locallibrary::merge::{self, MergeOptions};
use locallibrary::progress::Ctx;
use locallibrary::query::TrackSelector;
use locallibrary::undo_copy::{self, UndoCopyInfo};
use locallibrary::vault::Vault;
use locallibrary::{Error, paths};

const MYSETTING: &str = "PIONEER/MYSETTING.DAT";

/// A drive with settings and analysis files, whose first track has artwork, found by its path
/// alone.
fn drive(dir: &Path) -> PathBuf {
    let root = common::demo_drive(&common::isolate(dir, None), "Main");
    art(&root, 5);
    root
}

fn playlist(root: &Path, name: &str) -> String {
    apply(root, &[Edit::CreatePlaylist { path: name.into(), folder: false }]);
    newest(root)
}

fn art(root: &Path, shade: u8) {
    let first = common::library(root).tracks[0].file_path.clone();
    let image = ImageSource::Base64(BASE64_STANDARD.encode(png(300, 300, shade)));
    apply(root, &[Edit::SetArtwork { tracks: TrackSelector::paths([first]), image }]);
}

fn settings(root: &Path, language: &str) {
    let vault = Vault::open_or_init(root.ancestors().nth(2).unwrap().join("vault")).unwrap();
    let values = IndexMap::from([("language".to_string(), language.to_string())]);
    api::settings_set(&vault, &api::SetSettings { values, drive: None }).unwrap();
    let req = api::ApplySettings { drive: path(root), dry_run: false, create_missing: false };
    api::settings_apply(&vault, &req).unwrap();
}

fn cue(root: &Path, beat: u32) {
    let set = SetCue {
        hot_cue: Some("C".parse().unwrap()),
        at: CuePosition::Beat(beat),
        snap: false,
        loop_beats: None,
        name: None,
        color: None,
    };
    let tracks = TrackSelector { ids: vec![common::library(root).tracks[0].id], ..Default::default() };
    api::cues_apply(
        &api::EditCues { drive: path(root), collection: None, tracks, edit: api::CueOp::Set(set) },
        &Ctx::silent(),
    )
    .unwrap();
}

fn remove_track(root: &Path) {
    let ids = vec![common::library(root).tracks[0].id];
    let tracks = TrackSelector { ids, ..Default::default() };
    apply(root, &[Edit::DeleteTracks { tracks, keep_files: false }]);
}

fn undo_copies(root: &Path) -> Vec<UndoCopyInfo> {
    undo_copy::list(&Device::open(root).unwrap()).unwrap()
}

fn newest(root: &Path) -> String {
    undo_copies(root).remove(0).id
}

fn back_to(root: &Path, id: &str, force: bool) -> UndoRequest {
    UndoRequest { drive: Some(path(root)), undo_copy: Some(id.into()), force }
}

/// Go back to before `id`, saying which undo copy doing so took.
fn go_back(root: &Path, id: &str) -> String {
    api::undo_apply(&back_to(root, id, false), &Ctx::silent()).unwrap();
    newest(root)
}

/// `undo` with nothing named.
fn undo(root: &Path) -> String {
    let last = UndoRequest { drive: Some(path(root)), ..Default::default() };
    api::undo_apply(&last, &Ctx::silent()).unwrap();
    newest(root)
}

/// The later changes going back to before `id` says it takes back.
fn later(root: &Path, id: &str) -> Vec<String> {
    let plan = api::undo_plan(&back_to(root, id, false)).unwrap();
    plan.later.iter().map(|b| b.id.clone()).collect()
}

fn undo_copy_dir(root: &Path, id: &str) -> PathBuf {
    undo_copy::dir(&Device::open(root).unwrap(), id)
}

fn edit_info(root: &Path, id: &str, edit: impl FnOnce(&mut serde_json::Map<String, serde_json::Value>)) {
    let json = undo_copy_dir(root, id).join("undo-copy.json");
    let mut info: serde_json::Value = serde_json::from_slice(&fs::read(&json).unwrap()).unwrap();
    edit(info.as_object_mut().unwrap());
    fs::write(&json, serde_json::to_vec(&info).unwrap()).unwrap();
}

fn assert_same(root: &Path, want: &common::Files, what: &str) {
    let differ = common::changed_files(want, &common::drive_files(root));
    assert!(differ.is_empty(), "{what}: {differ:?}");
}

/// `change` after a playlist: going back to before the playlist leaves every file as it was then,
/// the plan naming the later change and each file it writes. Putting the undo's undo copy back redoes
/// both, and going back again takes both back again.
fn goes_back(change: impl Fn(&Path)) {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let before = common::drive_files(&root);
    let first = playlist(&root, "First");
    let between = common::drive_files(&root);
    change(&root);
    let after = common::drive_files(&root);
    let mut touched = common::changed_files(&between, &after);
    touched.retain(|k| before.contains_key(k) && !paths::DATABASE_FILES.contains(&k.as_str()));
    assert!(!touched.is_empty(), "the later change touches a file only its own undo copy holds");

    let changed = newest(&root);
    let plan = api::undo_plan(&back_to(&root, &first, false)).unwrap();
    assert_eq!(plan.later.iter().map(|b| &b.id).collect::<Vec<_>>(), [&changed]);
    let mut said: Vec<String> = plan.files.iter().map(|f| f.path.clone()).collect();
    said.sort();
    plan.apply(None, &Ctx::silent()).unwrap();
    assert_same(&root, &before, "back");
    assert_eq!(said, common::changed_files(&after, &before), "the plan's files are those written");

    for _ in 0..2 {
        go_back(&root, &newest(&root));
        assert_same(&root, &after, "redone");
        assert_eq!(later(&root, &first), [changed.as_str()], "redone, it's a later change again");
        go_back(&root, &first);
        assert_same(&root, &before, "back again");
    }
}

#[test]
fn a_later_settings_change_is_taken_back() {
    goes_back(|root| settings(root, "japanese"));
}

#[test]
fn a_later_cue_edit_is_taken_back() {
    goes_back(|root| cue(root, 9));
}

#[test]
fn a_later_artwork_change_is_taken_back() {
    goes_back(|root| art(root, 9));
}

/// The audio a later change removed comes back from that change's undo copy: it isn't missing.
#[test]
fn a_later_track_rm_is_taken_back_with_its_audio() {
    goes_back(remove_track);
}

/// A file several later changes touched is put back from the one nearest the change gone back to,
/// and to between them as it was there.
#[test]
fn a_file_comes_back_from_the_nearest_undo_copy() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let before = common::drive_files(&root);
    let first = playlist(&root, "First");
    art(&root, 9);
    let between = common::drive_files(&root);
    let second = playlist(&root, "Second");
    art(&root, 13);
    let redo = go_back(&root, &first);
    assert_same(&root, &before, "before both");
    go_back(&root, &redo);
    go_back(&root, &second);
    assert_same(&root, &between, "between them");
}

/// An undo's put-back audio that a redo leaves there (a plain undo's) is no reason to refuse going
/// back again: it's what would be put back.
#[test]
fn undone_redone_and_undone_again_a_track_keeps_its_audio() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let before = common::drive_files(&root);
    remove_track(&root);
    let removed = newest(&root);
    let redo = undo(&root);
    assert_same(&root, &before, "undone");
    go_back(&root, &redo);
    assert_eq!(common::library(&root).tracks.len(), 1, "redone");
    go_back(&root, &removed);
    assert_same(&root, &before, "undone again");
}

/// The image of the first track [`drive`] gave artwork to.
const IMAGE: &str = "PIONEER/Artwork/00001/a1.jpg";

/// A drive whose first track was removed, what it held before, and the undo copy of the removal. The
/// next artwork takes the name of the removed track's image.
fn removed(dir: &Path) -> (PathBuf, common::Files, String) {
    let root = drive(dir);
    let before = common::drive_files(&root);
    remove_track(&root);
    let removed = newest(&root);
    assert!(before.contains_key(IMAGE) && !root.join(IMAGE).exists(), "the image went with its track");
    (root, before, removed)
}

/// Every file of `want` is as it was then.
fn assert_holds(root: &Path, want: &common::Files) {
    let now = common::drive_files(root);
    let lost: Vec<&String> = want.iter().filter(|(k, v)| now.get(*k) != Some(*v)).map(|(k, _)| k).collect();
    assert!(lost.is_empty(), "{lost:?}");
}

/// Artwork set since, under the name of an image the change removed, is locallibrary's own change:
/// going back to before it isn't refused, and redone, undone again, it's as it was each time.
#[test]
fn later_artwork_under_a_removed_images_name_is_taken_back() {
    let dir = tempfile::tempdir().unwrap();
    let (root, before, removed) = removed(dir.path());
    art(&root, 9);
    let after = common::drive_files(&root);
    assert!(after.contains_key(IMAGE) && after[IMAGE] != before[IMAGE], "its name is taken again");
    for _ in 0..2 {
        go_back(&root, &removed);
        assert_holds(&root, &before);
        go_back(&root, &newest(&root));
        assert_holds(&root, &after);
    }
}

/// A medium copy a later change added (rekordbox hadn't left one) that something else deleted
/// since is as it was before that change: no reason to refuse going back, and it stays gone.
#[test]
fn a_later_changes_added_file_deleted_since_is_no_reason_to_refuse() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let medium = root.join(locallibrary::artwork::medium_variant(IMAGE));
    fs::remove_file(&medium).unwrap();
    let then = common::drive_files(&root);
    let friday = playlist(&root, "Friday");
    art(&root, 9);
    assert!(undo_copies(&root)[0].added.iter().any(|k| medium.ends_with(k)), "the art added its medium copy");
    fs::remove_file(&medium).unwrap();
    go_back(&root, &friday);
    assert_same(&root, &then, "as before the playlist");
}

/// Artwork undone leaves its image, which is no reason to pass by the removal before it.
#[test]
fn a_plain_undo_goes_past_an_image_an_undone_change_left() {
    let dir = tempfile::tempdir().unwrap();
    let (root, before, removed) = removed(dir.path());
    art(&root, 9);
    undo(&root);
    assert!(root.join(IMAGE).is_file(), "its image stays");
    let plan = api::undo_plan(&UndoRequest { drive: Some(path(&root)), ..Default::default() }).unwrap();
    assert_eq!(plan.undo_copy.id, removed);
    plan.apply(None, &Ctx::silent()).unwrap();
    assert_holds(&root, &before);
}

/// A merge that brings a removed track back writes its files again, and says only those: the rest
/// of what it copies is under names no undo copy holds.
#[test]
fn a_merge_bringing_a_removed_track_back_is_taken_back() {
    let dir = tempfile::tempdir().unwrap();
    let guest = tempfile::tempdir().unwrap();
    let (root, before, removed) = removed(dir.path());
    let src = Device::open_export(common::demo_drive(guest.path(), "Guest")).unwrap();
    let mut dst = Device::open_export(&root).unwrap();
    let opts = MergeOptions::default();
    let plan = merge::plan(&src, &dst, &opts, &Ctx::silent()).unwrap();
    assert_eq!(plan.new_tracks.len(), 1);
    merge::apply(&plan, &src, &mut dst, &opts, &Ctx::silent()).unwrap();

    let [merged, gone] = &undo_copies(&root)[..2] else { panic!("the merge's undo copy, and the removal's") };
    assert_eq!(gone.id, removed);
    let audio = |k: &&String| paths::classify(k) == Some(paths::FileClass::Audio);
    assert!(merged.wrote.keys().any(|k| audio(&k)), "{:?}", merged.wrote);
    assert!(merged.wrote.keys().all(|k| gone.files.contains(k)), "{:?}", merged.wrote);
    go_back(&root, &removed);
    assert_holds(&root, &before);
}

/// Another program's file under a removed file's name is no change of locallibrary's, though
/// locallibrary wrote one there before it: refused, named and left alone.
#[test]
fn another_programs_file_under_a_removed_images_name_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let (root, _, removed) = removed(dir.path());
    art(&root, 9);
    fs::write(root.join(IMAGE), png(80, 80, 200)).unwrap();
    let before = common::Before::take(&root);
    let err = api::undo_plan(&back_to(&root, &removed, false)).expect_err("refused");
    assert_eq!(err.detail().fields["changed"], serde_json::json!([IMAGE]), "{err}");
    let mut d = Device::open(&root).unwrap();
    assert_eq!(undo_copy::restore(&mut d, Some(&removed), false).unwrap_err().reason(), Some(Reason::ChangedSince));
    before.untouched(&root).unwrap();
}

/// Edits made in steps under one undo copy note what the last of them left.
#[test]
fn an_image_written_again_by_a_later_step_is_taken_back() {
    let dir = tempfile::tempdir().unwrap();
    let (root, before, removed) = removed(dir.path());
    let first = common::library(&root).tracks[0].file_path.clone();
    let steps = [9, 13].map(|shade| Edit::SetArtwork {
        tracks: TrackSelector::paths([first.clone()]),
        image: ImageSource::Base64(BASE64_STANDARD.encode(png(300, 300, shade))),
    });
    apply(&root, &steps);
    assert_eq!(undo_copies(&root)[1].id, removed, "one undo copy for both");
    go_back(&root, &removed);
    assert_holds(&root, &before);
}

/// An undo copy an earlier version made doesn't say what it wrote: refused as it was then, unless
/// forced.
#[test]
fn an_undo_copy_that_doesnt_say_what_it_wrote_is_refused_unless_forced() {
    let dir = tempfile::tempdir().unwrap();
    let (root, before, removed) = removed(dir.path());
    art(&root, 9);
    let art = newest(&root);
    edit_info(&root, &art, |info| drop(info.remove("wrote").expect("it says")));
    let err = api::undo_plan(&back_to(&root, &removed, false)).expect_err("refused");
    assert_eq!(err.reason(), Some(Reason::ChangedSince), "{err}");
    api::undo_apply(&back_to(&root, &removed, true), &Ctx::silent()).unwrap();
    assert_holds(&root, &before);
}

/// Changes undone already, by plain undos or going back to before an older one, and the undos
/// aren't taken back again; one redone is.
#[test]
fn a_change_undone_already_is_no_later_change() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let zeroth = playlist(&root, "Zeroth");
    let first = playlist(&root, "First");
    settings(&root, "japanese");
    let second = newest(&root);
    remove_track(&root);
    let third = newest(&root);
    assert_eq!(later(&root, &first), [third.as_str(), &second]);
    let redo = undo(&root);
    assert_eq!(later(&root, &first), [second.as_str()]);
    undo(&root);
    assert!(later(&root, &first).is_empty(), "{:?}", later(&root, &first));
    go_back(&root, &redo);
    assert_eq!(later(&root, &first), [third.as_str(), &second], "redone");
    // Back to before an older change than the one asked about next.
    go_back(&root, &zeroth);
    assert!(later(&root, &first).is_empty(), "{:?}", later(&root, &first));
}

/// What an undo took back goes by the order the changes were made in, not by the clocks of the
/// computers that made them.
#[test]
fn an_undo_of_a_change_made_on_a_fast_clock_is_still_one() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let zeroth = playlist(&root, "Zeroth");
    let fast = "20990101T000000.000Z";
    fs::rename(undo_copy_dir(&root, &zeroth), undo_copy_dir(&root, fast)).unwrap();
    let first = playlist(&root, "First");
    settings(&root, "japanese");
    assert_eq!(later(&root, &first), [newest(&root)]);
    go_back(&root, fast);
    assert!(later(&root, &first).is_empty(), "{:?}", later(&root, &first));
}

/// An undo cut off before it changed anything took nothing back: what it was to take back still
/// counts as a later change, and goes.
#[test]
fn a_change_an_undo_was_cut_off_before_taking_back_is_taken_back() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let before = common::drive_files(&root);
    let first = playlist(&root, "First");
    settings(&root, "japanese");
    let second = newest(&root);
    let after = common::drive_files(&root);
    let undoing = undo(&root);
    for (key, bytes) in &after {
        fs::write(paths::to_fs(&root, key), bytes).unwrap();
    }
    edit_info(&root, &undoing, |info| drop(info.remove("after")));
    Device::open(&root).unwrap().begin(LineageOp::Restore, "restore undo copy", Some(undoing)).unwrap();

    assert_eq!(later(&root, &first), [second.as_str()]);
    go_back(&root, &first);
    assert_same(&root, &before, "back");
}

/// A later change's file that something else changed since is refused, naming it, and left alone;
/// `undo` with no id passes that change by, lists nothing it would also take back, and leaves the
/// file; forced, going back puts it back.
#[test]
fn a_file_changed_by_something_else_since_is_refused_and_a_plain_undo_passes_it_by() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let was = fs::read(root.join(MYSETTING)).unwrap();
    let first = playlist(&root, "First");
    settings(&root, "japanese");
    let by_hand: Vec<u8> = fs::read(root.join(MYSETTING)).unwrap().into_iter().rev().collect();
    fs::write(root.join(MYSETTING), &by_hand).unwrap();

    let before = common::Before::take(&root);
    let err = api::undo_plan(&back_to(&root, &first, false)).expect_err("refused");
    assert_eq!(err.reason(), Some(Reason::ChangedSince), "{err}");
    assert!(err.to_string().contains(MYSETTING), "{err}");
    let mut d = Device::open(&root).unwrap();
    assert_eq!(undo_copy::restore(&mut d, Some(&first), false).unwrap_err().reason(), Some(Reason::ChangedSince));
    before.untouched(&root).unwrap();

    let plain = api::undo_plan(&UndoRequest { drive: Some(path(&root)), ..Default::default() }).unwrap();
    assert_eq!(plain.undo_copy.id, first);
    assert!(plain.later.is_empty() && plain.files.iter().all(|f| f.path != MYSETTING), "{:?}", plain.files);
    plain.apply(None, &Ctx::silent()).unwrap();
    assert_eq!(fs::read(root.join(MYSETTING)).unwrap(), by_hand);

    api::undo_apply(&back_to(&root, &first, true), &Ctx::silent()).unwrap();
    assert_eq!(fs::read(root.join(MYSETTING)).unwrap(), was);
    let kept = fs::read(paths::to_fs(&undo_copy_dir(&root, &newest(&root)), MYSETTING)).unwrap();
    assert_eq!(kept, by_hand, "what it replaced is kept");
}

/// An undo copy gone from in between is refused, naming those kept; forced, what's kept goes back,
/// with a warning. One gone from before the change is nobody's concern.
#[test]
fn an_undo_copy_gone_from_in_between_is_refused_unless_forced() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let first = playlist(&root, "First");
    let second = playlist(&root, "Second");
    let third = playlist(&root, "Third");
    fs::remove_dir_all(undo_copy_dir(&root, &second)).unwrap();

    let before = common::Before::take(&root);
    let err = api::undo_plan(&back_to(&root, &first, false)).expect_err("refused");
    assert_eq!(err.reason(), Some(Reason::UndoCopiesGone), "{err}");
    assert!(err.to_string().starts_with(&format!("1 undo copy(s) made since {first} are gone")), "{err}");
    assert!(err.to_string().contains(&third), "{err}");
    let mut d = Device::open(&root).unwrap();
    assert_eq!(undo_copy::restore(&mut d, Some(&first), false).unwrap_err().reason(), Some(Reason::UndoCopiesGone));
    before.untouched(&root).unwrap();
    // It's gone from before this one.
    assert!(api::undo_plan(&back_to(&root, &third, false)).is_ok());

    let forced = api::undo_plan(&back_to(&root, &first, true)).unwrap();
    assert!(forced.warnings[0].starts_with("1 undo copy(s) made since "), "{:?}", forced.warnings);
    assert_eq!(forced.gone.as_ref(), Some(&forced.warnings[0]));
    forced.apply(None, &Ctx::silent()).unwrap();
    assert!(common::library(&root).find_playlist("First").is_none());
}

/// A later undo copy that can't be read counts as gone, the newest too; one made before the change
/// is nobody's concern.
#[test]
fn a_later_undo_copy_that_cant_be_read_is_refused_unless_forced() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    let older = newest(&root);
    let first = playlist(&root, "First");
    settings(&root, "japanese");
    let second = newest(&root);
    for id in [&older, &second] {
        fs::write(undo_copy_dir(&root, id).join("undo-copy.json"), b"{ not json").unwrap();
    }
    let before = common::Before::take(&root);
    let err = api::undo_plan(&back_to(&root, &first, false)).expect_err("refused");
    assert_eq!(err.reason(), Some(Reason::UndoCopiesGone), "{err}");
    before.untouched(&root).unwrap();
    let warned = api::undo_plan(&back_to(&root, &first, true)).unwrap().warnings[0].clone();
    assert!(warned.starts_with("1 undo copy(s) made since "), "{warned}");
    assert!(warned.contains(&format!("({second} can't be read)")) && !warned.contains(&older), "{warned}");
}

/// A copy a later change kept that's gone, or isn't what the undo copy holds, is refused before anything
/// is written, forced or not.
#[test]
fn a_copy_gone_or_changed_is_refused_even_forced() {
    for rotten in [false, true] {
        let dir = tempfile::tempdir().unwrap();
        let root = drive(dir.path());
        let first = playlist(&root, "First");
        remove_track(&root);
        let kept = undo_copies(&root).remove(0);
        let audio = kept.files.iter().find(|f| paths::classify(f) == Some(paths::FileClass::Audio)).unwrap();
        let copy = paths::to_fs(&undo_copy_dir(&root, &kept.id), audio);
        match rotten {
            true => common::rot(&copy),
            false => fs::remove_file(&copy).unwrap(),
        }
        let before = common::Before::take(&root);
        for force in [false, true] {
            let err = api::undo_plan(&back_to(&root, &first, force)).expect_err("refused");
            match rotten {
                true => assert!(matches!(err.inner(), Error::Corrupt { .. }), "{err}"),
                false => assert!(err.to_string().contains(&format!("the copy of {audio} kept in undo copy")), "{err}"),
            }
            let mut d = Device::open(&root).unwrap();
            assert!(undo_copy::restore(&mut d, Some(&first), force).is_err());
            before.untouched(&root).unwrap();
        }
    }
}

/// A drive's changes are listed in the order they were made on it, whatever its computers' clocks
/// said.
#[test]
fn a_drives_changes_are_listed_in_its_own_order() {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    playlist(&root, "First");
    let second = playlist(&root, "Second");
    edit_info(&root, &second, |info| drop(info.insert("created".into(), "2001-01-01T00:00:00Z".into())));
    let want: Vec<String> = undo_copies(&root).into_iter().map(|b| b.id).collect();
    assert_eq!(want[0], second);
    let list = api::undo_list(None, &api::UndoListRequest { drive: Some(path(&root)) }).unwrap();
    assert_eq!(list.changes.iter().map(|c| c.id().to_string()).collect::<Vec<_>>(), want);
}

/// Whatever was changed, undone and redone before, going back to before any change or undo kept
/// leaves every file the drive had then as it was: none is lost or left as a later change made it.
#[hegel::test(test_cases = 60)]
fn prop_going_back_leaves_every_file_as_it_was(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let root = drive(dir.path());
    // Each undo copy's drive, as it was when the undo copy was taken.
    let mut then: IndexMap<String, common::Files> = IndexMap::new();
    for n in 0..8 {
        let (now, last) = (common::drive_files(&root), newest(&root));
        let ids: Vec<String> = then.keys().cloned().collect();
        match tc.draw(gs::integers::<u8>().max_value(6)) {
            0 => drop(playlist(&root, &format!("Set {n}"))),
            1 => settings(&root, tc.draw(gs::sampled_from(vec!["english", "japanese", "french"]))),
            2 => cue(&root, tc.draw(gs::integers::<u32>().min_value(1).max_value(32))),
            3 => art(&root, tc.draw(gs::integers::<u8>())),
            4 if common::library(&root).tracks.len() > 1 => remove_track(&root),
            5 if api::undo_plan(&UndoRequest { drive: Some(path(&root)), ..Default::default() }).is_ok() => {
                drop(undo(&root));
            }
            6 if !ids.is_empty() => {
                let id = tc.draw(gs::sampled_from(ids));
                go_back(&root, &id);
                let back = common::drive_files(&root);
                let lost: Vec<&String> =
                    then[&id].iter().filter(|(k, v)| back.get(*k) != Some(*v)).map(|(k, _)| k).collect();
                assert!(lost.is_empty(), "back to before {id}: {lost:?}");
            }
            _ => {}
        }
        let made = newest(&root);
        if made != last {
            then.insert(made, now);
        }
    }
}
