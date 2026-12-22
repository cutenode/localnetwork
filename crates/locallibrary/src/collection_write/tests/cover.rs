//! Saving a track's embedded cover into the collection (`collection_write::cover`).

use image::{GenericImageView, Rgb, RgbImage};
use loclib_rekordbox_db::test_util::coverless;

use super::*;
use crate::vault::prefs::VaultPrefs;

/// [`coverless`]'s track with no cover.
const COVERLESS: &str = "205356547";

/// A PNG `w` by `h`, all red.
fn png(w: u32, h: u32) -> Vec<u8> {
    let mut out = std::io::Cursor::new(Vec::new());
    RgbImage::from_pixel(w, h, Rgb([220, 20, 20])).write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

fn save(lib: &Lib, track: &str, cover: &[u8]) -> Result<bool> {
    save_cover(&lib.vault, &lib.db, DEFAULT_KEY, track, cover, &Ctx::silent())
}

/// The cover's folder in the share folder beside `master.db`.
fn folder(lib: &Lib) -> PathBuf {
    lib.db.parent().unwrap().join("share/PIONEER/Artwork/uui/d-205356547")
}

fn decoded(lib: &Lib, name: &str) -> image::DynamicImage {
    image::load_from_memory(&std::fs::read(folder(lib).join(name)).unwrap()).unwrap()
}

/// What the vault keeps of the collection's writes: backups, and nothing to undo.
fn backups(lib: &Lib) -> usize {
    std::fs::read_dir(backups_of(&lib.vault, &canonical(&lib.db))).map_or(0, |d| d.count())
}

/// A wide cover: `artwork.jpg` fit within 800, the smaller two square with the cover letterboxed
/// on black; over a backup in the vault, and nothing for undo to take back.
#[test]
fn a_cover_is_saved_in_rekordboxs_sizes_over_a_backup() {
    let lib = Lib::new(&coverless());
    assert!(save(&lib, COVERLESS, &png(1000, 500)).unwrap());
    assert_eq!(decoded(&lib, "artwork.jpg").dimensions(), (800, 400));
    for (name, side) in [("artwork_m.jpg", 240), ("artwork_s.jpg", 80)] {
        let image = decoded(&lib, name).to_rgb8();
        assert_eq!(image.dimensions(), (side, side), "{name}");
        let (top, middle) = (image.get_pixel(side / 2, 2).0, image.get_pixel(side / 2, side / 2).0);
        assert!(top.iter().all(|&c| c < 20), "{name}: black above: {top:?}");
        assert!(middle[0] > 180 && middle[1] < 60, "{name}: the cover in the middle: {middle:?}");
    }
    let c = masterdb::open(&lib.db, DEFAULT_KEY).unwrap().library_from_root(&Default::default());
    let track = c.tracks.iter().find(|t| t.id.to_string() == COVERLESS).unwrap();
    assert!(track.artwork_path.as_deref().is_some_and(|p| p.ends_with("/uui/d-205356547/artwork.jpg")));
    assert_eq!(backups(&lib), 1);
    assert!(written(&lib.vault, &lib.db).unwrap().is_empty());
}

/// A cover smaller than 800 is kept at its size.
#[test]
fn a_small_cover_isnt_enlarged() {
    let lib = Lib::new(&coverless());
    assert!(save(&lib, COVERLESS, &png(300, 300)).unwrap());
    assert_eq!(decoded(&lib, "artwork.jpg").dimensions(), (300, 300));
    assert_eq!(decoded(&lib, "artwork_m.jpg").dimensions(), (240, 240));
}

/// Turned off in the vault, nothing is written: not the collection, a file or a backup.
#[test]
fn nothing_is_saved_with_collection_covers_off() {
    let lib = Lib::new(&coverless());
    VaultPrefs { collection_covers: Some(false), ..Default::default() }.save(&lib.vault).unwrap();
    let before = std::fs::read(&lib.db).unwrap();
    assert!(!save(&lib, COVERLESS, &png(500, 500)).unwrap());
    assert_eq!(std::fs::read(&lib.db).unwrap(), before);
    assert!(!lib.db.parent().unwrap().join("share").exists());
    assert_eq!(backups(&lib), 0);

    VaultPrefs { collection_covers: Some(true), ..Default::default() }.save(&lib.vault).unwrap();
    assert!(save(&lib, COVERLESS, &png(500, 500)).unwrap());
}

/// While rekordbox runs it's refused, not kept to write later; once rekordbox quits it's saved.
#[test]
fn refused_while_rekordbox_runs() {
    let lib = Lib::new(&coverless());
    RUNNING.with(|r| r.store(true, Ordering::Relaxed));
    let before = std::fs::read(&lib.db).unwrap();
    let e = save(&lib, COVERLESS, &png(500, 500)).unwrap_err();
    assert!(e.to_string().contains("rekordbox"), "{e}");
    assert_eq!(std::fs::read(&lib.db).unwrap(), before);
    assert!(!lib.db.parent().unwrap().join("share").exists());
    assert!(staged(&lib.vault, &lib.db).unwrap().is_empty());

    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    assert!(save(&lib, COVERLESS, &png(500, 500)).unwrap());
}

/// A track with a cover keeps it: nothing is written, and no backup kept.
#[test]
fn a_track_with_a_cover_is_never_touched() {
    let lib = Lib::new(&coverless());
    let before = std::fs::read(&lib.db).unwrap();
    assert!(!save(&lib, &TRACK.to_string(), &png(500, 500)).unwrap());
    assert_eq!(std::fs::read(&lib.db).unwrap(), before);
    assert!(!lib.db.parent().unwrap().join("share").exists());
    assert_eq!(backups(&lib), 0);
}

/// What isn't an image is refused before anything is read or written.
#[test]
fn a_cover_that_isnt_an_image_is_refused() {
    let lib = Lib::new(&coverless());
    let before = std::fs::read(&lib.db).unwrap();
    assert!(save(&lib, COVERLESS, b"not an image").is_err());
    assert_eq!(std::fs::read(&lib.db).unwrap(), before);
    assert_eq!(backups(&lib), 0);
}

/// Any image (or what isn't one), for a track with or without a cover, with the vault's setting
/// any way and rekordbox open or not: saved in rekordbox's three sizes over a backup, or nothing at
/// all written.
#[hegel::test(test_cases = 10)]
fn prop_a_cover_is_saved_in_rekordboxs_sizes_or_nothing_is_written(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let lib = Lib::new(&coverless());
    let setting = match tc.draw(gs::weighted_booleans(0.2)) {
        true => Some(false),
        false => tc.draw(gs::sampled_from(vec![None, Some(true)])),
    };
    VaultPrefs { collection_covers: setting, ..Default::default() }.save(&lib.vault).unwrap();
    let side = || tc.draw(gs::integers::<u32>().min_value(1).max_value(1000));
    let (w, h) = (side(), side());
    let cover = match tc.draw(gs::weighted_booleans(0.8)) {
        true => png(w, h),
        false => tc.draw(gs::binary().max_size(16)),
    };
    let track = match tc.draw(gs::weighted_booleans(0.2)) {
        true => TRACK.to_string(),
        false => COVERLESS.to_string(),
    };
    let running = tc.draw(gs::weighted_booleans(0.2));
    RUNNING.with(|r| r.store(running, Ordering::Relaxed));
    let before = std::fs::read(&lib.db).unwrap();

    let saved = save(&lib, &track, &cover);
    RUNNING.with(|r| r.store(false, Ordering::Relaxed));
    let is_image = crate::artwork::Artwork::from_bytes(&cover).is_ok();
    let off = setting == Some(false);
    match saved {
        Ok(true) => {
            assert!(!off && is_image && !running && track == COVERLESS);
            let fit = |side: u32| (u64::from(side) * 800 / u64::from(w.max(h))) as u32;
            let (fw, fh) = decoded(&lib, "artwork.jpg").dimensions();
            match w.max(h) > 800 {
                true => assert!(
                    fw.max(fh) == 800 && fw.abs_diff(fit(w)) <= 1 && fh.abs_diff(fit(h)) <= 1,
                    "{w}x{h}: {fw}x{fh}"
                ),
                false => assert_eq!((fw, fh), (w, h)),
            }
            assert_eq!(decoded(&lib, "artwork_m.jpg").dimensions(), (240, 240));
            assert_eq!(decoded(&lib, "artwork_s.jpg").dimensions(), (80, 80));
            assert_eq!(backups(&lib), 1);
        }
        not => {
            // Off, nothing's read; then what isn't an image (of 16 by 16 at least) is refused, then
            // a write while rekordbox runs, and a track with a cover is left as it is.
            match not {
                Ok(_) => assert!(off || is_image && !running && track != COVERLESS),
                Err(e) => assert!(!off && (!is_image || running && e.to_string().contains("rekordbox")), "{e}"),
            }
            assert_eq!(std::fs::read(&lib.db).unwrap(), before);
            assert!(!lib.db.parent().unwrap().join("share").exists());
            assert_eq!(backups(&lib), 0);
        }
    }
}
