//! Art embedded in the computer's audio files and taken back out: what's kept to take it back,
//! for how long, and what happens to the files that can't take art or have gone since.

use crate::common::media::{png, wav};

use std::path::{Path, PathBuf};

use locallibrary::api;
use locallibrary::artwork::{self, Artwork};
use locallibrary::progress::Ctx;
use locallibrary::{Error, Vault};

fn art() -> Artwork {
    Artwork::from_bytes(&png(200, 200, 7)).unwrap()
}

/// A vault, and `names` written in the folder next to it (`.wav` ones as audio).
fn setup(dir: &Path, names: &[&str]) -> (Vault, Vec<PathBuf>) {
    let vault = Vault::open_or_init(dir.join("vault")).unwrap();
    let files = names
        .iter()
        .map(|n| {
            let p = dir.join(n);
            std::fs::write(&p, if n.ends_with(".wav") { wav() } else { b"not audio".to_vec() }).unwrap();
            p
        })
        .collect();
    (vault, files)
}

/// A file that can't take art is reported and the others go on; a run where none could keeps
/// no undo copy at all.
#[test]
fn files_that_cant_take_art_are_reported_and_leave_nothing_behind() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, files) = setup(dir.path(), &["a.wav", "notes.mp3"]);
    let image = dir.path().join("cover.png");
    let r = artwork::embed_with_undo_copy(&vault, &files, &art(), &image, &Ctx::silent()).unwrap();
    assert_eq!(r.embedded, [files[0].clone()]);
    assert_eq!(r.failed.len(), 1);
    let kept = artwork::embed_undo_copies(&vault).unwrap();
    assert_eq!(kept.len(), 1);
    assert_eq!(kept[0].files.iter().map(|f| &f.path).collect::<Vec<_>>(), [&files[0]]);
    assert_eq!(std::fs::read(&files[1]).unwrap(), b"not audio");

    let r = artwork::embed_with_undo_copy(&vault, &files[1..], &art(), &image, &Ctx::silent()).unwrap();
    assert!(r.embedded.is_empty() && r.undo_copy.is_none());
    assert_eq!(artwork::embed_undo_copies(&vault).unwrap().len(), 1, "no undo copy of nothing");
}

/// Only the latest five embeds are kept: each holds whole copies of the files it rewrote.
#[test]
fn only_the_latest_embeds_are_kept() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, files) = setup(dir.path(), &["a.wav"]);
    let image = dir.path().join("cover.png");
    let ids: Vec<String> = (0..7)
        .map(|_| {
            artwork::embed_with_undo_copy(&vault, &files, &art(), &image, &Ctx::silent()).unwrap().undo_copy.unwrap()
        })
        .collect();
    let kept: Vec<String> = artwork::embed_undo_copies(&vault).unwrap().into_iter().map(|b| b.id).collect();
    let newest: Vec<String> = ids.iter().rev().take(5).cloned().collect();
    assert_eq!(kept, newest);
}

/// Taking art back out needs an embed to take back; a file gone since is left out, and its
/// undo copy kept.
#[test]
fn taking_art_back_out_skips_files_gone_since() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, files) = setup(dir.path(), &["a.wav", "b.wav"]);
    assert!(matches!(artwork::restore_embedded(&vault, None), Err(Error::NotFound(_))));
    let image = dir.path().join("cover.png");
    let id = artwork::embed_with_undo_copy(&vault, &files, &art(), &image, &Ctx::silent()).unwrap().undo_copy.unwrap();
    assert!(matches!(artwork::restore_embedded(&vault, Some("nope")), Err(Error::NotFound(_))));
    std::fs::remove_file(&files[1]).unwrap();
    let r = artwork::restore_embedded(&vault, Some(&id)).unwrap();
    assert_eq!(r.restored, [files[0].clone()]);
    assert_eq!(r.skipped.iter().map(|s| s.reason.as_str()).collect::<Vec<_>>(), ["gone"]);
    assert_eq!(std::fs::read(&files[0]).unwrap(), wav());
    assert_eq!(artwork::embed_undo_copies(&vault).unwrap()[0].id, id, "kept for the file that's gone");
}

/// An embed that can't be read is in no other's way: what can be undone is listed without it,
/// saying so, and the others still come back out by id. The latest one can't be told, though.
#[test]
fn an_unreadable_embed_is_left_out_and_the_others_come_back_out() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, files) = setup(dir.path(), &["a.wav"]);
    let image = dir.path().join("cover.png");
    let id = artwork::embed_with_undo_copy(&vault, &files, &art(), &image, &Ctx::silent()).unwrap().undo_copy.unwrap();
    let damaged = vault.root().join("embed-undo-copies/20300101T000000.000Z");
    std::fs::create_dir_all(&damaged).unwrap();
    std::fs::write(damaged.join("undo-copy.json"), b"{ not json").unwrap();

    locallibrary::testing::volumes_on_this_thread(Some(Vec::new()));
    let list = api::undo_list(Some(&vault), &api::UndoListRequest::default()).unwrap();
    assert_eq!(list.changes.iter().map(|c| c.id()).collect::<Vec<_>>(), [id.as_str()]);
    assert_eq!(list.warnings.len(), 1);
    assert!(list.warnings[0].starts_with("the art embedded as 20300101T000000.000Z can't be read"), "{list:?}");

    for undo_copy in [None, Some("20300101T000000.000Z".to_string())] {
        let err = api::artwork_unembed_plan(&vault, &api::UnembedRequest { undo_copy }).unwrap_err();
        assert!(!matches!(err, Error::NotFound(_)), "it's there: {err}");
    }
    let plan = api::artwork_unembed_plan(&vault, &api::UnembedRequest { undo_copy: Some(id) }).unwrap();
    plan.apply(Some(&vault), &Ctx::silent()).unwrap();
    assert_eq!(std::fs::read(&files[0]).unwrap(), wav());
}

/// Embedding leaves out what isn't a file it can rewrite, and taking it back out leaves a file
/// that's gone since; with nothing embedded, or an embed that isn't there, it's refused.
#[test]
fn embedding_skips_what_it_cant_rewrite_and_unembedding_what_is_gone() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let image = dir.path().join("cover.png");
    std::fs::write(&image, png(300, 300, 40)).unwrap();
    let unembed = |undo_copy: Option<&str>| {
        api::artwork_unembed_plan(&vault, &api::UnembedRequest { undo_copy: undo_copy.map(Into::into) })
    };
    assert!(matches!(unembed(None), Err(Error::NotFound(m)) if m.contains("no embedded art")));

    let track = dir.path().join("track.wav");
    std::fs::write(&track, wav()).unwrap();
    let nowhere = dir.path().join("nowhere.mp3");
    let files = vec![track.clone(), dir.path().to_path_buf(), nowhere.clone()];
    let req = api::EmbedArtwork { files, image };
    let plan = api::artwork_embed_plan(&req).unwrap();
    assert_eq!(plan.files.iter().map(|f| &f.path).collect::<Vec<_>>(), [&track]);
    let skipped: Vec<(&str, &str)> = plan.skipped.iter().map(|s| (s.path.as_str(), s.reason.as_str())).collect();
    assert_eq!(skipped.len(), 2, "{skipped:?}");
    assert_eq!(skipped[0], (dir.path().display().to_string().as_str(), "not a file"));
    assert_eq!(skipped[1].0, nowhere.display().to_string(), "it isn't there");

    let report = api::artwork_embed(&vault, &req).unwrap();
    assert_eq!(report.failed.len(), 2, "the skipped files are reported as not done: {:?}", report.failed);
    let undo_copy = report.undo_copy.expect("kept");
    assert!(matches!(unembed(Some("nope")), Err(Error::NotFound(_))));
    std::fs::remove_file(&track).unwrap();
    let plan = unembed(Some(&undo_copy)).unwrap();
    assert!(plan.restored.is_empty());
    assert_eq!(plan.skipped.iter().map(|s| s.reason.as_str()).collect::<Vec<_>>(), ["gone"]);
}

/// Regression: a file rewritten in the second or two after art went in, at the same size, kept the
/// size and mtime the embed noted, so taking the art back out put the old copy over the rewrite.
/// The embed notes what the file held, and a file that holds something else is left alone; the
/// plan says so before anything is put back.
#[test]
fn a_file_rewritten_as_the_art_went_in_is_left_alone() {
    let dir = tempfile::tempdir().unwrap();
    let (vault, files) = setup(dir.path(), &["a.wav"]);
    let image = dir.path().join("cover.png");
    let id = artwork::embed_with_undo_copy(&vault, &files, &art(), &image, &Ctx::silent()).unwrap().undo_copy.unwrap();
    let mtime = locallibrary::fsutil::mtime_secs(&std::fs::metadata(&files[0]).unwrap());
    let mut rewritten = std::fs::read(&files[0]).unwrap();
    let last = rewritten.len() - 1;
    rewritten[last] ^= 0xff;
    std::fs::write(&files[0], &rewritten).unwrap();
    locallibrary::fsutil::set_mtime(&files[0], mtime).unwrap();

    let plan = api::artwork_unembed_plan(&vault, &api::UnembedRequest { undo_copy: Some(id.clone()) }).unwrap();
    assert!(plan.restored.is_empty(), "{:?}", plan.restored);
    let r = artwork::restore_embedded(&vault, Some(&id)).unwrap();
    assert_eq!(r.skipped.iter().map(|s| s.reason.as_str()).collect::<Vec<_>>(), ["changed since the art went in"]);
    assert_eq!(std::fs::read(&files[0]).unwrap(), rewritten);
}
