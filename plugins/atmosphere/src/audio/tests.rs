use hegel::TestCase;
use hegel::generators as gs;

use super::*;

/// `secs` seconds of silence as a WAV file (44.1 kHz, 16-bit stereo).
pub(crate) fn wav(secs: u32) -> Vec<u8> {
    let len = secs * 44_100 * 4;
    let mut w = Vec::with_capacity(44 + len as usize);
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + len).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    // PCM, 2 channels, 44.1 kHz, 176,400 bytes a second, 4 bytes a frame, 16 bits.
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&[1, 0, 2, 0]);
    w.extend_from_slice(&44_100u32.to_le_bytes());
    w.extend_from_slice(&176_400u32.to_le_bytes());
    w.extend_from_slice(&[4, 0, 16, 0]);
    w.extend_from_slice(b"data");
    w.extend_from_slice(&len.to_le_bytes());
    w.resize(44 + len as usize, 0);
    w
}

/// `frames` silent MP3 frames (128 kbit/s, 44.1 kHz), about 26 ms each.
pub(crate) fn mp3(frames: usize) -> Vec<u8> {
    [&[0xff, 0xfb, 0x90, 0x64][..], &[0; 413]].concat().repeat(frames)
}

/// An error's kind and message.
fn said(e: &RpcError) -> (&str, &str) {
    (e.kind().unwrap_or_default(), e.message.as_str())
}

/// A recording goes up as it is exactly when browsers play it and it fits. Otherwise it's AAC at
/// 128 kbit/s, or the most that fits, never under 64, and about no bigger than the limit; and a
/// recording too long for 64 to fit is refused.
#[hegel::test(test_cases = 500)]
fn prop_a_recording_goes_up_as_it_is_only_when_browsers_play_it_and_it_fits(tc: TestCase) {
    let limit = tc.draw(gs::integers::<u64>().min_value(1).max_value(MAX_BYTES));
    let bytes = tc.draw(gs::integers::<u64>().max_value(2 * MAX_BYTES));
    let duration = tc.draw(gs::integers::<u64>().max_value(24 * 3600));
    let playable = tc.draw(gs::booleans());
    let room = limit as f64 * HEADROOM;
    match encoding(playable, bytes, duration, limit) {
        Ok(Encoding::AsIs) => assert!(playable && bytes <= limit),
        Ok(Encoding::Aac { kbps, bytes: about }) => {
            assert!(!(playable && bytes <= limit));
            assert!((LEAST_KBPS..=KBPS).contains(&kbps), "{kbps}");
            assert_eq!(about, aac_bytes(kbps, duration.max(1)));
            assert!(about as f64 <= room, "{about} for {limit}");
            // The most that fits: a kbit/s more wouldn't.
            assert!(kbps == KBPS || aac_bytes(kbps + 1, duration.max(1)) as f64 > room, "{kbps}");
        }
        Err(e) => {
            assert!(!(playable && bytes <= limit));
            assert!(aac_bytes(LEAST_KBPS, duration.max(1)) as f64 > room, "{e:?}");
            assert!(e.message.starts_with("the recording is too long to upload"), "{e:?}");
        }
    }
}

/// What's read of a recording: its format, size and length, and whether browsers play it as it
/// is. What isn't audio is refused, saying what to do.
#[test]
fn a_recording_is_read_for_its_format_and_length() {
    let dir = tempfile::tempdir().unwrap();
    let (w, m, t) = (dir.path().join("set.wav"), dir.path().join("set.mp3"), dir.path().join("set.txt"));
    std::fs::write(&w, wav(2)).unwrap();
    std::fs::write(&m, mp3(40)).unwrap();
    std::fs::write(&t, "not audio").unwrap();
    let a = probe(&w).unwrap();
    assert_eq!((a.format.as_str(), a.bytes, a.duration_secs, a.playable), ("WAV", wav(2).len() as u64, 2, None));
    let a = probe(&m).unwrap();
    assert_eq!((a.format.as_str(), a.duration_secs, a.playable.as_deref()), ("MP3", 1, Some("audio/mpeg")));
    let e = probe(&t).unwrap_err();
    assert!(e.message.contains("isn't audio locallibrary can read") && e.message.contains("--recording FILE"), "{e:?}");
}

/// Chapters as ffmpeg reads them: times in milliseconds, each ending where the next starts, and
/// titles with `=`, `;`, `#`, `\` and newlines escaped by a backslash.
#[test]
fn ffmetadata_holds_the_chapters_escaped() {
    let chapters =
        [Chapter { start: 0, title: "A=B; C#1 \\ D".into() }, Chapter { start: 312, title: "two\nlines".into() }];
    assert_eq!(
        ffmetadata(&chapters, 3600),
        ";FFMETADATA1\n\
         [CHAPTER]\nTIMEBASE=1/1000\nSTART=0\nEND=312000\ntitle=A\\=B\\; C\\#1 \\\\ D\n\
         [CHAPTER]\nTIMEBASE=1/1000\nSTART=312000\nEND=3600000\ntitle=two\\\nlines\n"
    );
    assert_eq!(ffmetadata(&[], 60), ";FFMETADATA1\n");
}

/// Escaping over drawn titles: unescaped, it's the title again, and nothing ffmpeg reads as
/// special is left bare.
#[hegel::test(test_cases = 300)]
fn prop_ffmetadata_escaping_round_trips(tc: TestCase) {
    let title = tc.draw(gs::text().alphabet("ab=;#\\\n é").max_size(20));
    let escaped = escape(&title);
    let (mut back, mut chars) = (String::new(), escaped.chars());
    while let Some(c) = chars.next() {
        match c {
            '\\' => back.push(chars.next().expect("an escape escapes something")),
            '=' | ';' | '#' | '\n' => panic!("{c:?} bare in {escaped:?}"),
            c => back.push(c),
        }
    }
    assert_eq!(back, title);
}

/// Whether chapters can go into what goes up, over drawn recordings and encodings: anything ffmpeg
/// encodes, and an MP3 as it is; not AAC or M4A as it is.
#[hegel::test(test_cases = 100)]
fn prop_chapters_go_into_encodings_and_mp3s(tc: TestCase) {
    let playable = tc.draw(gs::optional(gs::sampled_from(vec!["audio/mpeg", "audio/mp4", "audio/aac"])));
    let encoded = tc.draw(gs::booleans());
    let audio = Audio {
        path: "set".into(),
        format: String::new(),
        bytes: 1,
        duration_secs: 1,
        playable: playable.map(String::from),
    };
    let how = if encoded { Encoding::Aac { kbps: KBPS, bytes: 1 } } else { Encoding::AsIs };
    assert_eq!(takes_chapters(&audio, how), encoded || playable == Some("audio/mpeg"), "{playable:?} {how:?}");
}

/// `frames` ADTS frames of AAC (LC, 44.1 kHz, stereo), each 32 bytes with a silent payload.
fn adts(frames: usize) -> Vec<u8> {
    [&[0xff, 0xf1, 0x50, 0x80, 0x04, 0x1f, 0xfc][..], &[0; 25]].concat().repeat(frames)
}

/// What a recording is read as: AAC alone, or in an M4A file, goes up as it is when it's AAC
/// (`audio/aac`, `audio/mp4`), and an M4A file of another codec says which and doesn't. A file that
/// isn't there, or can't be opened or read, says so; one that isn't audio says what to attach.
#[hegel::test(test_cases = 20)]
#[hegel::explicit_test_case(kind = 0u8, frames = 50usize)]
#[hegel::explicit_test_case(kind = 1u8, frames = 50usize)]
#[hegel::explicit_test_case(kind = 2u8, frames = 50usize)]
fn prop_a_recording_is_read_as_what_it_holds(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    // locallibrary's own audio fixtures.
    let fixture = |name: &str| {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../crates/locallibrary/tests/fixtures/audio").join(name)
    };
    let kind = tc.draw(gs::integers::<u8>().max_value(6));
    let frames = tc.draw(gs::integers::<usize>().min_value(50).max_value(400));
    let names = ["set.aac", "set.m4a", "alac.m4a", "gone.wav", "folder.wav", "locked.mp3", "notes.txt"];
    let path = dir.path().join(names[kind as usize]);
    match kind {
        0 => std::fs::write(&path, adts(frames)).unwrap(),
        1 => std::fs::copy(fixture("silence.m4a"), &path).map(|_| ()).unwrap(),
        2 => std::fs::copy(fixture("silence-alac.m4a"), &path).map(|_| ()).unwrap(),
        3 => {}
        4 => std::fs::create_dir(&path).unwrap(),
        // Opens, but holds nothing a reader knows.
        6 => std::fs::write(&path, "x".repeat(frames)).unwrap(),
        _ => {
            std::fs::write(&path, mp3(40)).unwrap();
            #[cfg(unix)]
            std::fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o000)).unwrap();
        }
    }
    let read = probe(&path);
    match kind {
        0 => {
            let a = read.unwrap();
            assert_eq!((a.format.as_str(), a.playable.as_deref()), ("AAC", Some("audio/aac")));
        }
        1 => {
            let a = read.unwrap();
            assert_eq!((a.format.as_str(), a.playable.as_deref()), ("M4A", Some("audio/mp4")));
        }
        2 => {
            let a = read.unwrap();
            assert_eq!((a.format.as_str(), a.playable), ("M4A (ALAC)", None));
        }
        3 => assert_eq!(said(&read.unwrap_err()).0, "io"),
        // A folder opens on Unix, and fails when it's read; on Windows it doesn't open.
        4 => assert_eq!(said(&read.unwrap_err()).0, if cfg!(unix) { "io" } else { "invalid" }),
        6 => {
            let e = read.unwrap_err();
            let (kind, message) = said(&e);
            assert_eq!(kind, "invalid", "{message}");
            assert!(
                message.contains("notes.txt can't be uploaded: it isn't audio locallibrary can read ("),
                "{message}"
            );
            assert!(message.ends_with("(`sets edit SET --recording FILE`)"), "{message}");
        }
        _ => {
            // Root can read it anyway.
            if let Err(e) = read {
                assert!(e.message.contains("isn't audio locallibrary can read"), "{e:?}");
            }
        }
    }
}

/// Encoding, with a stand-in ffmpeg first on `PATH` (a shell script, so not on Windows).
#[cfg(unix)]
pub(crate) mod with_ffmpeg {
    use std::os::unix::fs::PermissionsExt;
    use std::sync::Mutex;

    use loclib_progress::{CancelToken, Progress};

    use super::*;

    /// A folder for a stand-in ffmpeg (in `bin/`, the whole of `PATH` from now on: nextest gives
    /// each test a process of its own) and what it keeps.
    pub(crate) struct FakeTools(tempfile::TempDir);

    impl FakeTools {
        pub(crate) fn new() -> FakeTools {
            let dir = tempfile::tempdir().unwrap();
            std::fs::create_dir(dir.path().join("bin")).unwrap();
            // SAFETY: nextest gives each test a process of its own, and no other thread of it reads
            // the environment while the test sets it.
            unsafe { std::env::set_var("PATH", dir.path().join("bin")) };
            FakeTools(dir)
        }

        pub(crate) fn dir(&self) -> &Path {
            self.0.path()
        }

        /// `bin/<name>`, a shell script running `body` with `$d` the folder.
        pub(crate) fn script(&self, name: &str, body: &str) {
            let path = self.dir().join("bin").join(name);
            std::fs::write(&path, format!("#!/bin/sh\nd='{}'\n{body}", self.dir().display())).unwrap();
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    /// The progress events an encoding reported.
    #[derive(Default)]
    struct Recorded(Mutex<Vec<Event>>);

    impl Progress for Recorded {
        fn on_event(&self, event: &Event) {
            self.0.lock().unwrap().push(event.clone());
        }
    }

    /// A stand-in ffmpeg that notes its arguments and keeps a copy of the metadata file it's given
    /// (`-f ffmetadata -i FILE`, copied with the shell's builtins: `PATH` has only the stand-ins),
    /// writes `out` to the file it's told to, says how much it has written as ffmpeg's `-progress`
    /// does, and exits with `status` (saying `why` on standard error when that isn't 0).
    pub(crate) fn fake_ffmpeg(fake: &FakeTools, out: &str, status: u8, why: &str) {
        fake.script(
            "ffmpeg",
            &format!(
                "printf '%s\\n' \"$@\" >\"$d/ffmpeg-args\"\n\
                 keep() {{ while IFS= read -r l; do printf '%s\\n' \"$l\"; done <\"$1\" >\"$d/ffmpeg-metadata\"; }}\n\
                 f=; i=; for a; do [ \"$f\" = ffmetadata ] && [ \"$i\" = -i ] && keep \"$a\"; f=$i; i=$a; done\n\
                 for last; do :; done\nprintf '%s' '{out}' >\"$last\"\n\
                 printf 'total_size=N/A\\nprogress=continue\\ntotal_size=3\\nprogress=continue\\ntotal_size={}\\nprogress=end\\n'\n\
                 printf '%s\\n' '{why}' >&2\nexit {status}\n",
                out.len()
            ),
        );
    }

    /// The chapters an MP3's ID3v2 tag holds, in its table of contents' order: each one's times in
    /// milliseconds and title.
    fn id3_chapters(path: &Path) -> Vec<(std::ops::Range<u32>, String)> {
        let mut file = std::fs::File::open(path).unwrap();
        let mp3 = MpegFile::read_from(&mut file, ParseOptions::new()).unwrap();
        let tag = mp3.id3v2().unwrap();
        let toc = tag.iter().find_map(|f| match f {
            Frame::TableOfContents(t) => Some(t),
            _ => None,
        });
        let toc = toc.unwrap();
        assert!(toc.flags.top_level && toc.flags.ordered);
        let chapters = toc.entries.iter().map(|id| {
            tag.iter()
                .find_map(|f| match f {
                    Frame::Chapter(c) if c.id == *id => Some((c.times.clone(), c.title().unwrap().to_string())),
                    _ => None,
                })
                .unwrap()
        });
        chapters.collect()
    }

    /// Over formats, limits and chapters, with a stand-in ffmpeg: ffmpeg runs exactly when the
    /// recording can't go up as it is, as AAC at the bitrate chosen with its index at the front and
    /// the chapters from a metadata file it's given, and what goes up is what it wrote in the
    /// scratch folder, as audio/mp4, reported as it was written. Otherwise what goes up is the
    /// recording, as its own type: an MP3 with chapters as a copy with them in its ID3v2 tag and
    /// the same audio, unless they tip it over the limit, when it goes as it is with a warning.
    /// What's made is gone once the upload is.
    #[hegel::test(test_cases = 40)]
    fn prop_ffmpeg_encodes_only_what_cant_go_up_as_it_is(tc: TestCase) {
        let fake = FakeTools::new();
        fake_ffmpeg(&fake, "encoded", 0, "");
        let scratch = fake.dir().join("scratch");
        std::fs::create_dir(&scratch).unwrap();
        let is_mp3 = tc.draw(gs::booleans());
        let (name, bytes) = if is_mp3 {
            ("set.mp3", mp3(tc.draw(gs::integers::<usize>().min_value(40).max_value(200))))
        } else {
            ("set.wav", wav(tc.draw(gs::integers::<u32>().min_value(1).max_value(3))))
        };
        let path = fake.dir().join(name);
        std::fs::write(&path, &bytes).unwrap();
        // Tight: just big enough for the recording as it is.
        let limit = match tc.draw(gs::booleans()) {
            true => bytes.len() as u64,
            false => tc.draw(gs::integers::<u64>().min_value(8_000).max_value(2 * bytes.len() as u64)),
        };
        let audio = probe(&path).unwrap();
        let Ok(how) = encoding(audio.playable.is_some(), audio.bytes, audio.duration_secs, limit) else {
            return;
        };
        let starts = tc.draw(gs::subsequences((0..audio.duration_secs as u32).collect::<Vec<_>>()));
        let chapters: Vec<Chapter> = starts
            .into_iter()
            .map(|start| Chapter { start, title: tc.draw(gs::text().alphabet("ab=;#\\\n é").max_size(12)) })
            .collect();
        let recorded = Recorded::default();
        let ctx = Ctx::new(&recorded, CancelToken::default());
        let upload = prepare(&audio, how, limit, &chapters, &scratch, &ctx).unwrap();
        let args = std::fs::read_to_string(fake.dir().join("ffmpeg-args")).ok();
        let metadata = std::fs::read_to_string(fake.dir().join("ffmpeg-metadata")).ok();
        let events = recorded.0.lock().unwrap().clone();
        let written: u64 = events
            .iter()
            .filter_map(|e| match e {
                Event::Bytes { phase: Phase::Write, bytes } => Some(*bytes),
                _ => None,
            })
            .sum();
        let warned =
            events.iter().any(|e| matches!(e, Event::Warning { message } if message.contains("without chapters")));
        let made = upload.path().to_path_buf();
        match how {
            Encoding::AsIs => {
                assert!(is_mp3 && bytes.len() as u64 <= limit);
                assert!(args.is_none(), "ffmpeg didn't run");
                assert_eq!(upload.mime, "audio/mpeg");
                assert_eq!(std::fs::read(&path).unwrap(), bytes, "the recording itself is left alone");
                if chapters.is_empty() || warned {
                    assert_eq!(made, path);
                    // Warned only when the chapters didn't fit.
                    assert_eq!(warned, !chapters.is_empty());
                    assert!(warned || written == 0);
                } else {
                    assert_eq!(made.parent(), Some(scratch.as_path()), "made in the scratch folder");
                    let copy = std::fs::read(&made).unwrap();
                    assert!(copy.len() as u64 <= limit && copy.ends_with(&bytes), "the same audio after the tag");
                    let want: Vec<(std::ops::Range<u32>, String)> = ends(&chapters, audio.duration_secs)
                        .map(|(c, end)| (c.start * 1000..end as u32 * 1000, c.title.clone()))
                        .collect();
                    assert_eq!(id3_chapters(&made), want);
                    assert_eq!(written, audio.bytes);
                }
            }
            Encoding::Aac { kbps, .. } => {
                assert!(!is_mp3 || bytes.len() as u64 > limit);
                assert_eq!(made.parent(), Some(scratch.as_path()), "made in the scratch folder");
                assert_eq!(std::fs::read_to_string(&made).unwrap(), "encoded");
                assert_eq!(upload.mime, "audio/mp4");
                let args = args.unwrap();
                let given = args.lines().skip_while(|&a| a != "ffmetadata").nth(2);
                let output = format!("-vn\n-c:a\naac\n-b:a\n{kbps}k\n-movflags\n+faststart\n");
                match &metadata {
                    None => {
                        assert!(chapters.is_empty() && given.is_none(), "{args}");
                        assert!(args.contains(&format!("-i\n{}\n{output}-progress", path.display())), "{args}");
                    }
                    Some(m) => {
                        assert_eq!(m, &ffmetadata(&chapters, audio.duration_secs));
                        assert!(!Path::new(given.unwrap()).exists(), "the metadata file goes once ffmpeg's done");
                        let input = format!("-i\n{}\n-f\nffmetadata\n-i\n{}\n", path.display(), given.unwrap());
                        assert!(args.contains(&format!("{input}{output}-map_chapters\n1\n-progress")), "{args}");
                    }
                }
                assert!(args.ends_with(&format!("{}\n", made.display())), "{args}");
                assert_eq!(written, "encoded".len() as u64);
            }
        }
        drop(upload);
        assert_eq!(made.exists(), made == path);
    }

    /// How a stand-in ffmpeg goes wrong.
    #[derive(Debug, Clone, Copy)]
    enum Fails {
        /// It's there but can't be run.
        NotRunnable,
        /// It says its progress in bytes that aren't text, and writes something.
        Garbled,
        /// It removes the file it was told to write.
        RemovesItsOutput,
        /// The encoding is cancelled while it runs.
        Cancelled,
        /// There's no ffmpeg at all.
        Missing,
        /// It fails, saying why.
        Refuses,
        /// It writes more than the data server takes.
        TooBig,
    }

    /// An encoding that can't finish says why and leaves nothing to upload: no ffmpeg (saying to
    /// install it), one that can't be run, one that fails (saying its last word), one whose output
    /// is gone or more than the data server takes, or one cancelled. Progress that isn't text ends
    /// what's read of it, and the encoding goes on.
    #[hegel::test(test_cases = 15)]
    #[hegel::explicit_test_case(fails = Fails::TooBig, with_chapters = 0usize)]
    #[hegel::explicit_test_case(fails = Fails::Refuses, with_chapters = 1usize)]
    #[hegel::explicit_test_case(fails = Fails::Missing, with_chapters = 0usize)]
    #[hegel::explicit_test_case(fails = Fails::Garbled, with_chapters = 1usize)]
    fn prop_an_encoding_that_cant_finish_says_why(tc: TestCase) {
        let fails = tc.draw(gs::sampled_from(vec![
            Fails::NotRunnable,
            Fails::Garbled,
            Fails::RemovesItsOutput,
            Fails::Cancelled,
            Fails::Missing,
            Fails::Refuses,
            Fails::TooBig,
        ]));
        let fake = FakeTools::new();
        let path = fake.dir().join("set.wav");
        std::fs::write(&path, wav(1)).unwrap();
        let audio = probe(&path).unwrap();
        let ffmpeg = fake.dir().join("bin").join("ffmpeg");
        match fails {
            Fails::NotRunnable => {
                std::fs::write(&ffmpeg, "#!/bin/sh\nexit 0\n").unwrap();
                std::fs::set_permissions(&ffmpeg, std::fs::Permissions::from_mode(0o644)).unwrap();
            }
            Fails::Garbled => fake.script(
                "ffmpeg",
                "for last; do :; done\nprintf 'enc' >\"$last\"\nprintf 'total_size=1\\n\\377\\376\\ntotal_size=3\\n'\nexit 0\n",
            ),
            Fails::RemovesItsOutput => fake.script("ffmpeg", "for last; do :; done\n/bin/rm -f \"$last\"\nexit 0\n"),
            Fails::Cancelled | Fails::TooBig => fake_ffmpeg(&fake, "encoded", 0, ""),
            Fails::Refuses => fake_ffmpeg(&fake, "", 1, "set.wav: Invalid data found when processing input"),
            Fails::Missing => {}
        }
        let cancel = CancelToken::new();
        if matches!(fails, Fails::Cancelled) {
            cancel.cancel();
        }
        let recorded = Recorded::default();
        let ctx = Ctx::new(&recorded, cancel);
        let how = Encoding::Aac { kbps: KBPS, bytes: 16_000 };
        let chapters = [Chapter { start: 0, title: "Intro".into() }];
        let limit = if matches!(fails, Fails::TooBig) { 5 } else { MAX_BYTES };
        let with_chapters = tc.draw(gs::integers::<usize>().max_value(1));
        let prepared = prepare(&audio, how, limit, &chapters[..with_chapters], fake.dir(), &ctx);
        match fails {
            Fails::Garbled => {
                let upload = prepared.unwrap();
                assert_eq!(std::fs::read_to_string(upload.path()).unwrap(), "enc");
                let events = recorded.0.lock().unwrap();
                let written: Vec<u64> = events
                    .iter()
                    .filter_map(|e| match e {
                        Event::Bytes { phase: Phase::Write, bytes } => Some(*bytes),
                        _ => None,
                    })
                    .collect();
                assert_eq!(written, [1], "nothing after what isn't text is read");
            }
            Fails::NotRunnable => assert_eq!(said(&prepared.err().unwrap()).0, "external"),
            Fails::RemovesItsOutput => assert_eq!(said(&prepared.err().unwrap()).0, "io"),
            Fails::Missing => {
                let e = prepared.err().unwrap();
                let (kind, message) = said(&e);
                assert_eq!(kind, "not_found");
                assert!(message.contains("ffmpeg, which encodes the recording (WAV)"), "{message}");
                assert!(message.contains("https://ffmpeg.org"), "{message}");
            }
            Fails::Refuses => {
                let e = prepared.err().unwrap();
                let (kind, message) = said(&e);
                assert_eq!(kind, "external");
                assert!(message.ends_with("Invalid data found when processing input"), "{message}");
            }
            Fails::TooBig => {
                let e = prepared.err().unwrap();
                assert_eq!(e.message, "ffmpeg's encoding of the recording came to 7 B, more than 5 B");
            }
            Fails::Cancelled => assert_eq!(said(&prepared.err().unwrap()).0, "cancelled"),
        }
    }

    /// Chapters can't be added to a copy of what isn't an MP3 after all: it says so, and nothing
    /// goes up.
    #[hegel::test(test_cases = 10)]
    fn prop_chapters_cant_go_into_what_isnt_an_mp3(tc: TestCase) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("set.mp3");
        std::fs::write(&path, tc.draw(gs::sampled_from(vec!["not audio", "", "ID3"]))).unwrap();
        let audio = Audio {
            path: path.clone(),
            format: "MP3".into(),
            bytes: 10,
            duration_secs: 60,
            playable: Some("audio/mpeg".into()),
        };
        let chapters = [Chapter { start: 0, title: "Intro".into() }, Chapter { start: 30, title: "Peak".into() }];
        let e = prepare(&audio, Encoding::AsIs, MAX_BYTES, &chapters, dir.path(), &Ctx::silent()).err().unwrap();
        assert!(e.message.starts_with(&format!("adding chapters to a copy of {}: ", path.display())), "{e:?}");
    }
}
