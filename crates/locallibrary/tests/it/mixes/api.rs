//! Recorded mixes through the service layer: a drive's tracks fingerprinted, a recording matched
//! against them and its report kept, listed, read back, written as a page and as a data
//! document. The drive's audio here is placeholder bytes, so nothing decodes and a recording of
//! silence plays none of it: what's tested is the API around the identifier.

use crate::common::media::wav_of;
use crate::common::{self, path};

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::api::{self, IdentifyMix, LibraryCache};
use locallibrary::mix::{CoverSource, MixReport, MixSource};
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;

/// A recording is matched against the drive, kept in the vault and found there again: listed,
/// read back, and written as a page; as a data document it's written once unless replacing.
#[test]
fn a_recordings_report_is_kept_and_read_back() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![dir.path().join("volumes")]));
    let main = common::demo_drive(&dir.path().join("volumes"), "Main");
    let mix = dir.path().join("Friday night.wav");
    std::fs::write(&mix, wav_of(44_100, 16, 2, 2.0)).unwrap();
    let ctx = Ctx::silent();

    let index = api::mix_index(&vault, &api::IndexMixLibrary::default(), &ctx).unwrap();
    assert_eq!((index.tracks, index.indexed), (2, 0));
    assert_eq!(index.failed.len(), 2, "placeholder audio doesn't decode");

    let cache = LibraryCache::new(1);
    let identify =
        IdentifyMix { mix: mix.clone(), drive: Some(path(&main)), collection: None, tempo_range: None, cover: None };
    let req = api::IdentifyMixRequest { identify: identify.clone(), extras: true, save: true };
    let found = api::mix_identify_cached(&cache, &vault, &req, &ctx).unwrap();
    assert!(found.report.plays.is_empty() && found.extras.is_empty());
    assert_eq!(found.audio.as_deref(), Some(mix.as_path()), "the recording plays in a browser itself");
    let id = found.saved.expect("kept");
    // Given no drive, with two mounted, it's matched against both.
    common::demo_drive(&dir.path().join("volumes"), "Backup");
    let both = IdentifyMix { drive: None, ..identify.clone() };
    let req = api::IdentifyMixRequest { identify: both, extras: false, save: false };
    let found = api::mix_identify_cached(&cache, &vault, &req, &ctx).unwrap();
    let mut names: Vec<&str> = found.report.sources.iter().map(|s| s.name()).collect();
    names.sort_unstable();
    assert_eq!(names, ["Backup", "Main"]);
    std::fs::remove_dir_all(dir.path().join("volumes/Backup")).unwrap();

    let kept = api::mix_reports_list(vault.root()).unwrap();
    assert_eq!(kept.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), [id.as_str()]);
    assert_eq!(kept[0].title, "Friday night");
    let got = api::mix_report_get(vault.root(), &api::ReportRef { id: id.clone(), extras: true }).unwrap();
    assert_eq!((got.saved.as_deref(), got.report.mix.path.as_path()), (Some(id.as_str()), mix.as_path()));
    let page = api::mix_report_html(&vault, &api::ReportHtml { id: id.clone(), inline: true }, None).unwrap();
    assert!(page.path.is_file() && page.path.ends_with(format!("{id}.html")));
    assert_eq!(page.html.map(|h| h.len() as u64), Some(page.bytes));

    let out = dir.path().join("friday.json");
    let export = |replace| api::ExportMix { identify: identify.clone(), output: Some(out.clone()), replace };
    let doc = api::mix_export_cached(&cache, &vault, &export(false), &ctx).unwrap();
    let written: serde_json::Value = serde_json::from_slice(&std::fs::read(&out).unwrap()).unwrap();
    assert_eq!(written["format"], doc.format);
    assert!(api::mix_export_cached(&cache, &vault, &export(false), &ctx).is_err(), "not replaced unasked");
    assert!(api::mix_export_cached(&cache, &vault, &export(true), &ctx).is_ok());
}

/// A cover given with the request goes into the report and its data document; a file that
/// isn't an image is refused.
#[test]
fn a_given_cover_goes_into_the_report() {
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![dir.path().join("volumes")]));
    let main = common::demo_drive(&dir.path().join("volumes"), "Main");
    let mix = dir.path().join("Friday night.wav");
    std::fs::write(&mix, wav_of(44_100, 16, 2, 2.0)).unwrap();
    let cover = dir.path().join("cover.png");
    image::RgbImage::from_pixel(32, 32, image::Rgb([200, 40, 90])).save(&cover).unwrap();
    let (cache, ctx) = (LibraryCache::new(1), Ctx::silent());
    let identify =
        |cover| IdentifyMix { mix: mix.clone(), drive: Some(path(&main)), collection: None, tempo_range: None, cover };

    let req = api::IdentifyMixRequest { identify: identify(Some(cover.clone())), extras: false, save: false };
    let found = api::mix_identify_cached(&cache, &vault, &req, &ctx).unwrap();
    assert!(
        matches!(&found.report.mix.cover, Some(CoverSource::Given(p)) if *p == cover),
        "{:?}",
        found.report.mix.cover
    );
    let export = api::ExportMix { identify: identify(Some(cover.clone())), output: None, replace: false };
    let doc = api::mix_export_cached(&cache, &vault, &export, &ctx).unwrap();
    assert!(doc.mix.cover.is_some_and(|c| c.starts_with("data:image/jpeg;base64,")));

    let notes = dir.path().join("notes.txt");
    std::fs::write(&notes, "not an image").unwrap();
    let req = api::IdentifyMixRequest { identify: identify(Some(notes)), extras: false, save: false };
    let err = api::mix_identify_cached(&cache, &vault, &req, &ctx).unwrap_err();
    assert!(err.to_string().contains("notes.txt can't be a cover"), "{err}");
}

/// Asked to, a recording is matched against rekordbox's collection too, after the drives, or on
/// its own with none mounted; its report keeps it as a source of its own.
#[test]
fn a_recording_is_matched_against_the_collection_when_asked() {
    use loclib_rekordbox_db::masterdb::DEFAULT_KEY;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    locallibrary::testing::volumes_on_this_thread(Some(vec![dir.path().join("volumes")]));
    let db = dir.path().join("master.db");
    std::fs::write(&db, loclib_rekordbox_db::test_util::sample().encrypted(DEFAULT_KEY)).unwrap();
    let collection = api::CollectionRef { db: Some(db), key: Some(DEFAULT_KEY.into()) };
    let mix = dir.path().join("Friday night.wav");
    std::fs::write(&mix, wav_of(44_100, 16, 2, 2.0)).unwrap();
    let ctx = Ctx::silent();

    assert!(matches!(api::mix_libraries(None, None), Err(locallibrary::Error::NotFound(_))), "nothing to look in");
    let kinds = |sources: Vec<locallibrary::mix::SourceLibrary>| -> Vec<String> {
        sources.iter().map(|s| s.source.label()).collect()
    };
    assert_eq!(kinds(api::mix_libraries(None, Some(&collection)).unwrap()), ["rekordbox's collection"]);
    common::demo_drive(&dir.path().join("volumes"), "Main");
    assert_eq!(kinds(api::mix_libraries(None, Some(&collection)).unwrap()), ["Main", "rekordbox's collection"]);

    let cache = LibraryCache::new(1);
    let identify = IdentifyMix { mix, drive: None, tempo_range: None, cover: None, collection: Some(collection) };
    let req = api::IdentifyMixRequest { identify, extras: false, save: true };
    let found = api::mix_identify_cached(&cache, &vault, &req, &ctx).unwrap();
    let json = serde_json::to_value(&found.report.sources).unwrap();
    assert_eq!(json[1]["kind"], "collection", "{json}");
    assert!(json[1]["tracks"].as_u64().unwrap() > 0, "{json}");
    let id = found.saved.expect("kept");
    // With extras, which a debug build finds no collection of rekordbox's own to take from.
    let got = api::mix_report_get(vault.root(), &api::ReportRef { id, extras: true }).unwrap();
    assert_eq!(got.report.sources, found.report.sources, "read back as it was kept");
}

/// With none of an export's drives plugged in, a recording is matched against the export as the
/// vault's latest snapshot of it left it: its tracks' audio is the vault's copy. Named, the export
/// is looked for there too, and a kept report is read back with it.
#[test]
fn a_recording_is_matched_against_an_export_the_vault_keeps() {
    use locallibrary::sync::{self, PullOptions};
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let volumes = common::isolate(dir.path(), Some(vault.root()));
    let main = common::demo_drive(&volumes, "Main");
    let mut device = locallibrary::device::Device::open_export(&main).unwrap();
    sync::pull(&vault, &mut device, &PullOptions::default(), &Ctx::silent()).unwrap();
    let mix = dir.path().join("Friday night.wav");
    std::fs::write(&mix, wav_of(44_100, 16, 2, 2.0)).unwrap();
    let ctx = Ctx::silent();
    let labels = |drive: Option<&str>| -> Vec<String> {
        api::mix_libraries(drive, None).unwrap().iter().map(|s| s.source.label()).collect()
    };
    assert_eq!(labels(None), ["Main"], "a plugged-in drive stands for its export");
    let key = locallibrary::paths::key(&device.library().unwrap().tracks[0].file_path);
    assert_eq!(device.file_key(&key.to_uppercase()).as_ref(), Some(&key), "the drive's own spelling");

    std::fs::remove_dir_all(&main).unwrap();
    assert_eq!(labels(None), ["Main in the vault"]);
    assert_eq!(labels(Some("Main")), ["Main in the vault"]);
    assert!(matches!(api::mix_libraries(Some("Elsewhere"), None), Err(locallibrary::Error::NotFound(_))));
    // The vault's copy stands in for each of the export's files, found in any letter case under
    // the drive's own spelling, and a file it doesn't have isn't looked for elsewhere.
    let kept = &api::mix_libraries(None, None).unwrap()[0].device;
    assert!(kept.path(&key).starts_with(vault.root()) && kept.path(&key).is_file(), "{key}");
    assert_eq!(kept.file_key(&key.to_uppercase()), Some(key));
    assert!(matches!(kept.checked_path("Contents/elsewhere.mp3"), Err(locallibrary::Error::NotFound(_))));

    let identify = IdentifyMix { mix, drive: None, collection: None, tempo_range: None, cover: None };
    let req = api::IdentifyMixRequest { identify, extras: false, save: true };
    let found = api::mix_identify_cached(&LibraryCache::new(1), &vault, &req, &ctx).unwrap();
    let library = &found.report.library;
    assert_eq!((library.tracks, library.missing.len(), library.failed.len()), (2, 0, 2), "the vault's audio was read");
    let json = serde_json::to_value(&found.report.sources).unwrap();
    assert_eq!((&json[0]["kind"], &json[0]["export"]), (&"kept".into(), &"Main".into()), "{json}");
    let id = found.saved.expect("kept");
    let got = api::mix_report_get(vault.root(), &api::ReportRef { id, extras: true }).unwrap();
    assert_eq!(got.report.sources, found.report.sources);

    // A kept report's play from the export gets its waveform from the vault's copy of its analysis.
    let track = api::mix_libraries(None, None).unwrap()[0].library.tracks[0].clone();
    let played = MixReport { plays: vec![super::report::play(&track, 0.0)], ..found.report };
    let id = locallibrary::mix::report::save(&vault, &played).unwrap();
    let got = api::mix_report_get(vault.root(), &api::ReportRef { id, extras: true }).unwrap();
    assert!(got.extras[0].wave.is_some(), "{:?}", got.extras);
}

/// A name two mounted drives share is refused as it is, rather than looked for in the vault as a
/// name no drive has would be.
#[test]
fn a_name_two_drives_share_is_refused() {
    use locallibrary::sync::{self, PullOptions};
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let (a, b) = (dir.path().join("a"), dir.path().join("b"));
    common::isolate(dir.path(), Some(vault.root()));
    locallibrary::testing::volumes_on_this_thread(Some(vec![a.clone(), b.clone()]));
    let mut device = locallibrary::device::Device::open_export(common::demo_drive(&a, "Main")).unwrap();
    sync::pull(&vault, &mut device, &PullOptions::default(), &Ctx::silent()).unwrap();
    common::demo_drive(&b, "Main");
    let e = api::mix_libraries(Some("Main"), None).err().expect("refused");
    assert!(matches!(e, locallibrary::Error::Invalid(_)), "{e}");
}

/// Whichever exports' drives are taken away, a recording is matched against each drive still
/// plugged in and each other export as the vault keeps it: the export found by its name, its
/// files read from the vault in any letter case, and a kept report read back from its snapshot.
#[hegel::test(test_cases = 5)]
fn prop_each_export_with_no_drive_plugged_in_is_matched_as_the_vault_keeps_it(tc: TestCase) {
    use locallibrary::sync::{self, PullOptions};
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let volumes = common::isolate(dir.path(), Some(vault.root()));
    let ctx = Ctx::silent();
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(3));
    let mut exports = Vec::new();
    for name in &["Main", "Backup", "Away"][..n] {
        let root = common::demo_drive(&volumes, name);
        let mut device = locallibrary::device::Device::open_export(&root).unwrap();
        sync::pull(&vault, &mut device, &PullOptions::default(), &ctx).unwrap();
        exports.push((*name, root, tc.draw(gs::booleans())));
    }
    for (_, root, _) in exports.iter().filter(|(_, _, away)| *away) {
        std::fs::remove_dir_all(root).unwrap();
    }
    let label = |name: &str, away: bool| if away { format!("{name} in the vault") } else { name.to_string() };
    let sorted = |mut labels: Vec<String>| {
        labels.sort_unstable();
        labels
    };
    let labels = |drive| sorted(api::mix_libraries(drive, None).unwrap().iter().map(|s| s.source.label()).collect());
    assert_eq!(labels(None), sorted(exports.iter().map(|(name, _, away)| label(name, *away)).collect()));
    let (name, _, away) = &exports[tc.draw(gs::integers::<usize>().max_value(n - 1))];
    assert_eq!(labels(Some(name)), [label(name, *away)]);
    assert!(matches!(api::mix_libraries(Some("Elsewhere"), None), Err(locallibrary::Error::NotFound(_))));

    for kept in api::mix_libraries(None, None).unwrap().iter().filter(|s| matches!(s.source, MixSource::Kept { .. })) {
        for track in &kept.library.tracks {
            let key = locallibrary::paths::key(&track.file_path);
            let asked = if tc.draw(gs::booleans()) { key.to_uppercase() } else { key.to_lowercase() };
            let at = kept.device.path(&asked);
            assert!(at.starts_with(vault.root()) && at.is_file(), "{asked}");
            assert_eq!(kept.device.checked_path(&asked).unwrap(), at);
            assert_eq!(kept.device.file_key(&asked), Some(key));
        }
        assert!(matches!(kept.device.checked_path("Contents/elsewhere.mp3"), Err(locallibrary::Error::NotFound(_))));
    }

    let mix = dir.path().join("Friday night.wav");
    std::fs::write(&mix, wav_of(44_100, 16, 2, 1.0)).unwrap();
    let identify = IdentifyMix { mix, drive: None, collection: None, tempo_range: None, cover: None };
    let req = api::IdentifyMixRequest { identify, extras: false, save: true };
    let found = api::mix_identify_cached(&LibraryCache::new(1), &vault, &req, &ctx).unwrap();
    let sources = &found.report.sources;
    assert_eq!(sorted(sources.iter().map(MixSource::label).collect()), labels(None));
    for s in sources.iter().filter(|s| matches!(s, MixSource::Kept { .. })) {
        assert_eq!(s.skipped(), Some(format!("{}: none of its 2 tracks has audio in the vault", s.name())));
    }
    let got = api::mix_report_get(vault.root(), &api::ReportRef { id: found.saved.clone().unwrap(), extras: true });
    assert_eq!(&got.unwrap().report.sources, sources);

    // A play from a kept export gets its waveform from the vault's copy of its analysis.
    let Some(source) = sources.iter().position(|s| matches!(s, MixSource::Kept { .. })) else { return };
    let libraries = api::mix_libraries(None, None).unwrap();
    let held = libraries.iter().find(|l| l.source.label() == sources[source].label()).unwrap();
    let play = locallibrary::mix::Play { source, ..super::report::play(&held.library.tracks[0], 0.0) };
    let played = MixReport { plays: vec![play], ..found.report };
    let id = locallibrary::mix::report::save(&vault, &played).unwrap();
    let got = api::mix_report_get(vault.root(), &api::ReportRef { id, extras: true }).unwrap();
    assert!(got.extras[0].wave.is_some(), "{:?}", got.extras);
}
