//! `art`: tracks without artwork, artwork found beside the audio or set by hand and saved back
//! out, and artwork embedded into files on this computer and taken back out.

use serde_json::json;

use crate::support::{Env, line, path};

#[test]
fn art_commands_say_what_they_found() {
    let env = Env::new();
    let a = env.demo("A");
    let missing = env.ok(&["art", "A"]);
    assert_eq!(
        missing.lines().collect::<Vec<_>>(),
        ["    #1  Loopmasters - Demo Track 1", "    #2  Loopmasters - Demo Track 2", "2 track(s) without artwork"]
    );
    let none = env.ok(&["art", "auto", "A", "--dry-run"]);
    assert_eq!(none.trim(), "0 found, 2 still missing");

    // A cover next to the audio is found.
    let cover = a.join("Contents/Loopmasters/UnknownAlbum/cover.jpg");
    image::RgbImage::from_pixel(300, 300, image::Rgb([200, 30, 30])).save(&cover).unwrap();
    let found = env.ok(&["art", "auto", "A", "--dry-run"]);
    assert!(line(&found, "#1").contains("<- ") && found.ends_with("2 found, 0 still missing\n"), "{found}");
    assert!(env.ok(&["--yes", "art", "auto", "A"]).contains("✓ artwork set on 2 track(s)"));
    assert!(env.ok(&["art", "A"]).starts_with("0 track(s) without artwork"));

    // Set by hand, then saved back out.
    let image = env.outside("art.png");
    image::RgbImage::from_pixel(300, 300, image::Rgb([30, 30, 200])).save(&image).unwrap();
    let plan = env.ok(&["art", "set", "A", path(&image), "--track", "2", "--dry-run"]);
    assert!(plan.contains("  - set the artwork of 1 track(s)\n"), "{plan}");
    let set = env.ok(&["--yes", "art", "set", "A", path(&image), "--track", "2"]);
    assert!(set.contains("✓ 1 change(s) written to export.pdb\n"), "{set}");
    // Again on that track alone: its images are replaced, the database stays.
    let again = env.ok(&["--yes", "art", "set", "A", path(&image), "--track", "2"]);
    assert!(again.contains("✓ 1 change(s) written\n"), "{again}");
    let out = env.outside("saved.jpg");
    assert!(env.ok(&["art", "export", "A", "2", "-o", path(&out)]).contains("✓ wrote "));
    assert!(std::fs::read(&out).unwrap().starts_with(b"\xff\xd8\xff"), "a JPEG");
    // Nothing embedded yet (here, not even a vault to keep it in).
    assert!(env.fails(1, &["art", "unembed", "--dry-run"]).contains("not found: no locallibrary vault"));

    // Embedded into a file on this computer, then taken back out.
    let song = env.outside("song.wav");
    std::fs::write(&song, silent_wav()).unwrap();
    let plan = env.ok(&["art", "embed", path(&image), path(&song), "--dry-run"]);
    assert!(
        plan.contains(" in 1 file(s) on this computer") && line(&plan, "song.wav").ends_with("song.wav "),
        "{plan}"
    );
    let done = env.ok(&["--yes", "art", "embed", path(&image), path(&song)]);
    assert!(done.contains("✓ embedded into 1 file(s)\n"), "{done}");
    let undo_copy =
        line(&done, "locallibrary undo").split_whitespace().nth(2).unwrap().trim_end_matches('`').to_string();
    let embedded = std::fs::read(&song).unwrap();
    assert_ne!(embedded, silent_wav());
    assert!(line(&env.ok(&["vault"]), "  embeds ").ends_with(" KB kept for `art unembed`"), "a copy is kept");
    // Listed with the drives' changes, by the id `undo` and `art unembed --from` take.
    assert!(line(&env.ok(&["undo", "--list"]), &undo_copy).contains("  art embedded  this computer: 1 file(s), "));
    // A dry run of either plans putting it back, and writes nothing.
    for dry in [&["undo", &undo_copy, "--dry-run"][..], &["art", "unembed", "--from", &undo_copy, "--dry-run"]] {
        let v = env.json(dry);
        assert_eq!(
            (&v["outcome"], &v["plan"]["undo_copy"]["id"]),
            (&json!("dry_run"), &json!(undo_copy)),
            "{dry:?}: {v}"
        );
        assert_eq!(std::fs::read(&song).unwrap(), embedded, "{dry:?} wrote");
    }
    // Forcing means nothing for art: a file changed since is always left as it is.
    let forced = env.fails(1, &["--yes", "undo", &undo_copy, "--force"]);
    assert!(forced.contains("--force is for a drive's change"), "{forced}");
    assert_eq!(std::fs::read(&song).unwrap(), embedded, "refused");
    assert!(env.ok(&["--yes", "undo", &undo_copy]).ends_with("✓ put back 1 file(s)\n"));
    assert_eq!(std::fs::read(&song).unwrap(), silent_wav());
}

/// Art embedded into two files, one gone since: taking it back out puts back the other, says
/// which it skipped and why (exit status 5, partly done), and keeps the copy; the copy's files
/// are then all changed or gone, so there's nothing to do.
#[test]
fn taking_art_back_out_skips_the_files_gone_since() {
    let env = Env::new();
    let image = env.outside("art.png");
    image::RgbImage::from_pixel(300, 300, image::Rgb([30, 30, 200])).save(&image).unwrap();
    let (kept, gone) = (env.outside("kept.wav"), env.outside("gone.wav"));
    for song in [&kept, &gone] {
        std::fs::write(song, silent_wav()).unwrap();
    }
    let done = env.ok(&["--yes", "art", "embed", path(&image), path(&kept), path(&gone)]);
    assert!(done.contains("✓ embedded into 2 file(s)\n"), "{done}");
    std::fs::remove_file(&gone).unwrap();
    let r = env.run(&["--yes", "art", "unembed"]);
    assert_eq!(r.code, 5, "{}{}", r.out, r.err);
    // Said in the plan, and again in what it did, as a file can go between the two.
    let skipped = format!("! {}: gone\n", gone.display());
    assert_eq!(r.out.matches(&skipped).count(), 2, "{}", r.out);
    assert!(r.out.ends_with(&format!("{skipped}✓ put back 1 file(s)\n")), "{}", r.out);
    assert_eq!(std::fs::read(&kept).unwrap(), silent_wav());

    let v = env.json(&["--yes", "art", "unembed"]);
    assert_eq!(v["outcome"], "nothing_to_do", "{v}");
    assert_eq!(std::fs::read(&kept).unwrap(), silent_wav());
}

/// A tenth of a second of silence, as a WAV file.
pub(crate) fn silent_wav() -> Vec<u8> {
    let samples = [0u8; 8820];
    let mut wav = b"RIFF".to_vec();
    wav.extend((36 + samples.len() as u32).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    // PCM, one channel, 44.1 kHz, two bytes a frame, 16-bit.
    for field in [16u32.to_le_bytes(), [1, 0, 1, 0], 44100u32.to_le_bytes(), 88200u32.to_le_bytes(), [2, 0, 16, 0]] {
        wav.extend(field);
    }
    wav.extend(b"data");
    wav.extend((samples.len() as u32).to_le_bytes());
    wav.extend(samples);
    wav
}
