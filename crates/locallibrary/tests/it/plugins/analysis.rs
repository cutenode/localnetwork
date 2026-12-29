//! Structured analysis (feature `analysis`): an analyzer's beat grid, phrases and waveform kept
//! apart from its columns, refused when they're not what they say, and written to the tracks'
//! analysis files as an edit plan only when asked (`plugins.apply_analysis`); and plugins'
//! operations planning analysis edits, which takes `analysis:plan`.

use locallibrary::analysis_edit::NewAnalysis;
use locallibrary::anlz::{self, Bands, Beat, Mood, Phrase, PhraseKind, SongStructure};
use locallibrary::edit::Edit;
use locallibrary::fields::roles::{self, PartsChosen, RoleOrPart};
use locallibrary::fields::{Analyzer, FieldStore, OverlayStore};
use locallibrary::paths;
use locallibrary::plugin::{AnalysisPart, ApplyAnalysis};

use super::*;

/// The echo manifest with the analyzer `heard` answering a beat grid, phrases, a waveform and a
/// tempo: what the test writes in each audio file.
fn structured() -> String {
    let fields = json!({ "grid": "beats", "phrases": "phrases", "wave": "waveform", "tempo": "number" });
    let heard = json!({ "name": "heard", "title": "Heard", "version": "1", "fields": fields });
    text(&crate::manifests::push(echo(), "/contributes/analyzers", heard))
}

fn heard() -> Analyzer {
    Analyzer { plugin: "echo".into(), analyzer: "heard".into(), version: "1".into() }
}

fn grid(n: usize, from: u32) -> Vec<Beat> {
    (0..n).map(|i| Beat { beat_number: (i % 4) as u16 + 1, bpm: 120.0, time_ms: from + i as u32 * 500 }).collect()
}

fn phrases() -> SongStructure {
    let phrase = |kind, start_beat, end_beat| Phrase { kind, start_beat, end_beat, fill_beat: None };
    SongStructure {
        mood: Mood::Mid,
        phrases: vec![phrase(PhraseKind::Intro, 1, 33), phrase(PhraseKind::Chorus, 33, 65)],
    }
}

/// What the analyzer answers for a track: its grid of `beats`, phrases, a waveform of `columns`
/// at 75 a second in a blob, and a tempo.
fn answer(beats: usize, columns: usize) -> Value {
    let bands = Bands((0..columns).map(|i| [i as u8, 100, 200]).collect());
    json!({
        "grid": grid(beats, 25),
        "phrases": phrases(),
        "wave": { "blob": "wave.bands", "columns_per_sec": 75.0 },
        "tempo": 120.0,
        "blobs": { "wave.bands": bands.pack() },
    })
}

impl Fixture {
    fn hear_all(&self, answers: &[Value]) -> Vec<locallibrary::Track> {
        let tracks = common::library(&self.drive).tracks;
        for (t, answer) in tracks.iter().zip(answers) {
            std::fs::write(self.audio(t), answer.to_string()).unwrap();
        }
        tracks
    }

    fn audio(&self, t: &locallibrary::Track) -> PathBuf {
        paths::to_fs(&self.drive, &paths::key(&t.file_path))
    }

    fn apply_analysis(&self, parts: &[AnalysisPart], overwrite: bool) -> Result<Planned<EditPlan>> {
        let req = ApplyAnalysis {
            plugin: Some("echo".into()),
            analyzer: Some("heard".into()),
            drive: "USB".into(),
            parts: parts.to_vec(),
            tracks: None,
            overwrite,
        };
        self.plugins.plan_apply_analysis(&req, &self.vault, &Ctx::silent())
    }
}

use locallibrary::edit::EditPlan;
use locallibrary::op::Planned;

/// The grid, phrases and waveform go to the overlay vault (the waveform put at 150 columns a
/// second), the tempo to the columns; the structured fields are no columns.
#[test]
fn structured_fields_are_kept_apart_from_the_columns() {
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let tracks = f.hear_all(&[answer(64, 300), json!({ "grid": null, "phrases": null, "wave": null, "tempo": 1 })]);
    let analyzed = f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
    assert_eq!((analyzed.analyzed, analyzed.failed), (2, 0));
    let overlays = OverlayStore::in_vault(&f.vault);
    let kept = overlays.get(&f.audio(&tracks[0]), &heard()).unwrap();
    assert_eq!(kept.beats, Some(grid(64, 25)));
    assert_eq!(kept.phrases, Some(phrases()));
    let wave = kept.waveform.unwrap();
    assert_eq!((wave.0.len(), wave.0[0], wave.0[599]), (600, [0, 100, 200], [43, 100, 200]));
    assert_eq!(overlays.get(&f.audio(&tracks[1]), &heard()), None, "nothing to report, nothing kept");
    let fields = FieldStore::in_vault(&f.vault).get(&f.audio(&tracks[0]), &[heard()]);
    assert_eq!(serde_json::to_value(&fields["echo"]["heard"]).unwrap(), json!({ "tempo": 120.0 }));
    let columns: Vec<String> = f.plugins.fields().into_keys().collect();
    assert_eq!(columns, ["echo.bytes", "echo.tempo"]);
    // Drawn from the first analyzer with each.
    let shown = overlays.first(&f.audio(&tracks[0]), &[heard()], &PartsChosen::new(), true);
    assert_eq!((shown.beats_from, shown.overlay.beats.map(|b| b.len())), (Some(heard()), Some(64)));
}

/// A structured field that isn't what its type says fails the track, saying why, and keeps
/// nothing of it.
#[test]
fn structured_fields_that_arent_what_they_say_fail_the_track() {
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let bad_beat = json!({ "grid": [{ "beat_number": 7, "bpm": 120.0, "time_ms": 0 }] });
    let not_beats = json!({ "grid": [1, 2] });
    let tracks = f.hear_all(&[bad_beat, not_beats]);
    let analyzed = f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
    let errors: Vec<&str> = analyzed.failures.iter().map(|x| x.error.as_str()).collect();
    assert_eq!(errors.len(), 2);
    assert!(errors[0].ends_with("its grid: beat 1 is beat 7 of its bar: 1-4"), "{}", errors[0]);
    assert!(errors[1].ends_with("its field grid isn't the beats heard declares"), "{}", errors[1]);
    let overlays = OverlayStore::in_vault(&f.vault);
    assert!(tracks.iter().all(|t| overlays.get(&f.audio(t), &heard()).is_none()));
    for (wave, why) in [
        (json!({ "blob": "gone.bands", "columns_per_sec": 75.0 }), "its wave: its file \"gone.bands\" isn't there"),
        (
            json!({ "blob": "two.bands", "columns_per_sec": 75.0 }),
            "its wave isn't three bytes a column, at least one column",
        ),
        (json!({ "blob": "two.bands", "columns_per_sec": 0.0 }), "its field wave isn't the waveform heard declares"),
    ] {
        f.hear_all(&[json!({ "wave": wave, "blobs": { "two.bands": [1, 2] } })]);
        // Kept already: analysed again by a version of its own.
        let _ = std::fs::remove_dir_all(f.vault.root().join("cache/fields"));
        let analyzed =
            f.plugins.analyze("echo", "heard", "USB", Some(&[tracks[0].id]), &f.vault, &Ctx::silent()).unwrap();
        let error = &analyzed.failures[0].error;
        assert!(error.contains(why), "{error}");
    }
}

/// What the analyzer kept is written to the tracks' analysis files as an edit plan: only over
/// what they have when asked, a grid with its BPM, phrases only on the grid they count, and a
/// track whose files can't take a waveform left out, saying why.
#[test]
fn the_analysis_is_written_as_an_edit() {
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let tracks = f.hear_all(&[answer(64, 300), answer(64, 300)]);
    // Only the first is analysed yet.
    f.plugins.analyze("echo", "heard", "USB", Some(&[tracks[0].id]), &f.vault, &Ctx::silent()).unwrap();
    let kept = f.apply_analysis(&[AnalysisPart::Grid, AnalysisPart::Phrases], false).unwrap();
    assert!(kept.noop, "the track has a grid and phrases: {:?}", kept.summary);
    assert_eq!(
        kept.warnings,
        [
            "1 track(s) aren't analysed by Heard yet",
            "2 of what's asked the tracks have already, kept: overwrite to replace it"
        ]
    );
    f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();

    // Phrases alone count the analyzer's grid, not the tracks'.
    let alone = f.apply_analysis(&[AnalysisPart::Phrases], true).unwrap();
    assert!(alone.noop);
    assert_eq!(alone.warnings, ["2 track(s)' phrases left out: they count the beats of Heard's grid, not the track's"]);
    // Their files hold rekordbox's colour overview and band gains, which the waveform keeps.
    let waveform = f.apply_analysis(&[AnalysisPart::Waveform], true).unwrap();
    assert_eq!(waveform.summary[0], "write the waveform from Heard to 2 track(s)");
    assert!(waveform.warnings.iter().all(|w| !w.contains("left out")), "{:?}", waveform.warnings);

    let planned = f.apply_analysis(&[AnalysisPart::Grid, AnalysisPart::Phrases], true).unwrap();
    assert_eq!(&*planned.operation, "plugins.apply_analysis");
    assert_eq!(planned.summary[0], "write the grid and phrases from Heard to 2 track(s)");
    planned.apply(None, &Ctx::silent()).unwrap();
    let device = locallibrary::Device::open_export(&f.drive).unwrap();
    for t in common::library(&f.drive).tracks {
        let a = anlz::load(&device, &t);
        assert_eq!((a.beats, a.structure, t.bpm), (grid(64, 25), Some(phrases()), 120.0));
    }
    let journal = api::edits_list(&locallibrary::api::DriveRef { drive: common::path(&f.drive) }).unwrap();
    assert_eq!(journal.len(), 1, "journaled");
    assert!(f.apply_analysis(&[AnalysisPart::Grid, AnalysisPart::Phrases], true).unwrap().noop, "as it is now");
}

/// The echo manifest with the analyzer `heard` answering a cover alone.
fn with_cover() -> String {
    let heard = json!({ "name": "heard", "title": "Heard", "version": "1", "fields": { "art": "cover" } });
    text(&crate::manifests::push(echo(), "/contributes/analyzers", heard))
}

/// A PNG of `width` x `height`.
fn png(width: u32, height: u32) -> Vec<u8> {
    let image = image::RgbImage::from_fn(width, height, |x, y| image::Rgb([x as u8, y as u8, 128]));
    let mut out = std::io::Cursor::new(Vec::new());
    image.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}

/// A cover is kept as a square JPEG, centre-cropped, as large as its shorter side up to 800
/// pixels; one that isn't an image fails the track. Shown where a track has none, it isn't
/// written to tracks yet.
#[test]
fn a_cover_is_kept_as_a_square_jpeg() {
    let f = Fixture::new(|dir| vec![spec(dir, &with_cover(), &[])], Options::default());
    let cover = |bytes: Vec<u8>| json!({ "art": { "blob": "art.png" }, "blobs": { "art.png": bytes } });
    let tracks = f.hear_all(&[cover(png(1000, 900)), cover(png(300, 200))]);
    let analyzed = f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
    assert_eq!((analyzed.analyzed, analyzed.failed), (2, 0));
    let overlays = OverlayStore::in_vault(&f.vault);
    for (t, side) in tracks.iter().zip([800, 200]) {
        let kept = overlays.get(&f.audio(t), &heard()).unwrap().cover.unwrap();
        assert_eq!(image::guess_format(&kept).unwrap(), image::ImageFormat::Jpeg);
        let image = image::load_from_memory(&kept).unwrap();
        assert_eq!((image.width(), image.height()), (side, side));
    }
    let shown = overlays.first(&f.audio(&tracks[0]), &[heard()], &PartsChosen::new(), true);
    assert_eq!(shown.cover_from, Some(heard()));
    let e = f.apply_analysis(&[AnalysisPart::Cover], false).unwrap_err();
    assert_eq!(
        e.to_string(),
        "an analyzer's cover isn't written to tracks yet: the player shows it where a track has none"
    );

    for (bytes, why) in
        [(b"not an image".to_vec(), "its art isn't an image locallibrary reads"), (png(10, 10), "too small")]
    {
        f.hear_all(&[cover(bytes)]);
        let _ = std::fs::remove_dir_all(f.vault.root().join("cache/fields"));
        let analyzed =
            f.plugins.analyze("echo", "heard", "USB", Some(&[tracks[0].id]), &f.vault, &Ctx::silent()).unwrap();
        let error = &analyzed.failures[0].error;
        assert!(error.contains(why), "{error}");
    }
}

#[test]
fn only_what_the_analyzer_works_out_is_written() {
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let e = |parts: &[AnalysisPart]| f.apply_analysis(parts, false).unwrap_err().to_string();
    assert_eq!(e(&[]), "say what to write: grid, phrases, waveform");
    let req = ApplyAnalysis {
        plugin: Some("echo".into()),
        analyzer: Some("size".into()),
        drive: "USB".into(),
        parts: vec![AnalysisPart::Grid],
        tracks: Some(vec![9999]),
        overwrite: false,
    };
    let size = f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err();
    assert_eq!(size.to_string(), "File size works out no grid");
    let req = ApplyAnalysis { analyzer: Some("heard".into()), ..req };
    assert_eq!(f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err().code(), "not_found");
}

/// [`structured`] with a second analyzer after `heard`, `also`, working out a beat grid and a
/// waveform of its own.
fn competing() -> String {
    let fields = json!({ "also_grid": "beats", "also_wave": "waveform" });
    crate::manifests::adding(
        &structured(),
        "/contributes/analyzers",
        json!({ "name": "also", "title": "Also", "version": "1", "fields": fields }),
    )
}

fn also() -> Analyzer {
    Analyzer { analyzer: "also".into(), ..heard() }
}

/// The grid each track's analysis edit in `planned` writes, in order.
fn grids_written(planned: &Planned<EditPlan>) -> Vec<Option<Vec<Beat>>> {
    let grid = |e: &Edit| match e {
        Edit::SetAnalysis { analysis, .. } => Some(analysis.beats.clone()),
        _ => None,
    };
    planned.plan.recorded.iter().filter_map(grid).collect()
}

/// Each part of the analysis is drawn, and written with no analyzer named, from the analyzer
/// chosen for it (`plugin roles grid echo.also`), else from the first with it for the track. A
/// track the chosen one hasn't analysed is drawn from another, and written from none; an analyzer
/// without the part isn't chosen for it, and a part turned off is read from none.
#[test]
fn each_part_is_drawn_and_written_from_the_analyzer_chosen_for_it() {
    use locallibrary::fields::Overlay;
    let f = Fixture::new(|dir| vec![spec(dir, &competing(), &[])], Options::default());
    let tracks = f.hear_all(&[json!({}), json!({})]);
    let overlays = OverlayStore::in_vault(&f.vault);
    let wave = |n: u8| Some(Bands(vec![[n, n, n]; 300]));
    for t in &tracks {
        let theirs = Overlay { beats: Some(grid(64, 25)), phrases: Some(phrases()), waveform: wave(1), cover: None };
        overlays.put(&f.audio(t), &heard(), &theirs).unwrap();
    }
    // `also` has analysed the first track alone.
    let ours = Overlay { beats: Some(grid(64, 30)), phrases: None, waveform: wave(2), cover: None };
    overlays.put(&f.audio(&tracks[0]), &also(), &ours).unwrap();
    let offered = f.plugins.roles();
    let names = |part| offered[&RoleOrPart::Part(part)].iter().map(|r| r.name()).collect::<Vec<_>>();
    assert_eq!(names(AnalysisPart::Grid), ["echo.heard", "echo.also"]);
    assert_eq!(names(AnalysisPart::Phrases), ["echo.heard"]);
    locallibrary::testing::roles_on_this_thread(Some(offered.clone()));
    let drawn = |i: usize| {
        let chosen = roles::parts_chosen(Some(&f.vault));
        overlays.first(&f.audio(&tracks[i]), &f.plugins.analyzers(), &chosen, true)
    };
    let named = ApplyAnalysis {
        plugin: Some("echo".into()),
        analyzer: Some("heard".into()),
        drive: "USB".into(),
        parts: vec![AnalysisPart::Grid],
        tracks: None,
        overwrite: true,
    };
    let unnamed = ApplyAnalysis { plugin: None, analyzer: None, ..named.clone() };
    let plan = |req: &ApplyAnalysis| f.plugins.plan_apply_analysis(req, &f.vault, &Ctx::silent());

    // None chosen: the first with each.
    let shown = drawn(0);
    assert_eq!((shown.beats_from, shown.waveform_from), (Some(heard()), Some(heard())));
    let planned = plan(&unnamed).unwrap();
    assert_eq!(planned.summary[0], "write the grid from Heard and Also to 2 track(s)");
    assert_eq!(grids_written(&planned), [Some(grid(64, 25)), Some(grid(64, 25))]);

    // Chosen: drawn from that one first, the other parts as they were; written from it alone.
    roles::choose(&f.vault, AnalysisPart::Grid, Some("echo.also")).unwrap();
    let shown = drawn(0);
    assert_eq!(
        (shown.beats_from, shown.phrases_from, shown.waveform_from),
        (Some(also()), Some(heard()), Some(heard()))
    );
    assert_eq!(shown.phrases_grid, Some(grid(64, 25)), "phrases count their own analyzer's beats");
    assert_eq!(drawn(1).beats_from, Some(heard()), "a track it hasn't analysed is drawn from another");
    let planned = plan(&unnamed).unwrap();
    assert_eq!(planned.summary[0], "write the grid from Also to 1 track(s)");
    assert_eq!(grids_written(&planned), [Some(grid(64, 30))], "nor written from another");
    assert_eq!(grids_written(&plan(&named).unwrap()), [Some(grid(64, 25)), Some(grid(64, 25))], "named");
    let e = roles::choose(&f.vault, AnalysisPart::Phrases, Some("echo.also")).unwrap_err();
    assert_eq!(e.to_string(), "echo.also doesn't work out phrases: echo.heard does");

    // Turned off: from none.
    roles::turn_off(&f.vault, AnalysisPart::Grid).unwrap();
    assert_eq!((drawn(0).beats_from, drawn(1).beats_from), (None, None));
    assert_eq!(
        plan(&unnamed).unwrap_err().to_string(),
        "no analyzer works out grid, or none is chosen to: `locallibrary plugin roles grid` says"
    );
    let half = ApplyAnalysis { analyzer: None, ..named };
    assert_eq!(plan(&half).unwrap_err().to_string(), "name the analyzer with its plugin, or neither");
    locallibrary::testing::roles_on_this_thread(None);
}

/// [`structured`] with `heard`'s phrases shown only, and a second analyzer after it, `also`, with
/// phrases of its own.
fn shown_only() -> String {
    let fields = json!({ "grid": "beats", "phrases": "phrases", "wave": "waveform", "tempo": "number" });
    let why = json!({ "phrases": "they're a guess" });
    let heard = json!({ "name": "heard", "title": "Heard", "version": "1", "fields": fields, "shown_only": why });
    let also = json!({ "name": "also", "title": "Also", "version": "1", "fields": { "also_phrases": "phrases" } });
    let m = crate::manifests::push(echo(), "/contributes/analyzers", heard);
    text(&crate::manifests::push(m, "/contributes/analyzers", also))
}

/// Phrases an analyzer only shows are never written, overwriting or not: asked for by name, or
/// chosen for them, it's refused, saying why; drawn from it first for a track, they're left out,
/// saying so, while its grid and another's phrases are written.
#[hegel::test(test_cases = 4)]
fn prop_what_an_analyzer_only_shows_is_never_written(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::fields::Overlay;
    let overwrite = tc.draw(gs::booleans());
    let f = Fixture::new(|dir| vec![spec(dir, &shown_only(), &[])], Options::default());
    let tracks = f.hear_all(&[json!({}), json!({})]);
    let overlays = OverlayStore::in_vault(&f.vault);
    for t in &tracks {
        let heard_kept = Overlay { beats: Some(grid(64, 25)), phrases: Some(phrases()), waveform: None, cover: None };
        overlays.put(&f.audio(t), &heard(), &heard_kept).unwrap();
        overlays.put(&f.audio(t), &also(), &Overlay { phrases: Some(phrases()), ..Overlay::default() }).unwrap();
    }
    let said = "Heard's phrases are only shown where a track has none, never written to it: they're a guess";
    let e = f.apply_analysis(&[AnalysisPart::Grid, AnalysisPart::Phrases], overwrite).unwrap_err();
    assert_eq!((e.code(), e.to_string().as_str()), ("invalid", said));
    let grids = grids_written(&f.apply_analysis(&[AnalysisPart::Grid], overwrite).unwrap()).len();
    assert_eq!(grids, if overwrite { 2 } else { 0 }, "its grid is, over the tracks' own when asked");

    let offered = f.plugins.roles();
    locallibrary::testing::roles_on_this_thread(Some(offered));
    let unnamed = ApplyAnalysis {
        plugin: None,
        analyzer: None,
        drive: "USB".into(),
        parts: vec![AnalysisPart::Grid, AnalysisPart::Phrases],
        tracks: None,
        overwrite,
    };
    let plan = |req: &ApplyAnalysis| f.plugins.plan_apply_analysis(req, &f.vault, &Ctx::silent());
    // Heard's are drawn first, so neither track's phrases are written; its grid is.
    let planned = plan(&unnamed).unwrap();
    let expected = if overwrite { vec![Some(grid(64, 25)); 2] } else { Vec::new() };
    assert_eq!(grids_written(&planned), expected);
    let phrases_written = |p: &Planned<EditPlan>| {
        let written = |e: &Edit| matches!(e, Edit::SetAnalysis { analysis, .. } if analysis.phrases.is_some());
        p.plan.recorded.iter().filter(|e| written(e)).count()
    };
    assert_eq!(phrases_written(&planned), 0);
    let left_out = "2 of what's asked is left out: the analyzer it's from only shows it (`locallibrary plugin roles` chooses another)";
    assert!(planned.warnings.iter().any(|w| w == left_out), "{:?}", planned.warnings);
    // Chosen for them, Heard's are refused; Also's are written.
    roles::choose(&f.vault, AnalysisPart::Phrases, Some("echo.heard")).unwrap();
    assert_eq!(plan(&unnamed).unwrap_err().to_string(), said);
    roles::choose(&f.vault, AnalysisPart::Phrases, Some("echo.also")).unwrap();
    let phrases_alone = ApplyAnalysis { parts: vec![AnalysisPart::Phrases], ..unnamed };
    let planned = plan(&phrases_alone).unwrap();
    assert!(planned.warnings.iter().all(|w| !w.contains("only shows")), "{:?}", planned.warnings);
    locallibrary::testing::roles_on_this_thread(None);
}

/// For any parts two analyzers kept for an audio file and any choice for each part (none, either
/// analyzer, or turned off), each part comes from the analyzer chosen for it if that has it, from
/// none once turned off, else from the first with it; where the chosen one hasn't it, from the
/// other when drawing (`fallback`) and from none when writing. Phrases come with their own
/// analyzer's grid.
#[hegel::test(test_cases = 100)]
fn prop_each_part_is_drawn_from_the_analyzer_chosen_for_it(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::fields::Overlay;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let overlays = OverlayStore::in_vault(&vault);
    let audio = dir.path().join("a.mp3");
    std::fs::write(&audio, b"audio").unwrap();
    let analyzers = [heard(), Analyzer { analyzer: "other".into(), ..heard() }];
    let mut kept = Vec::new();
    for (i, a) in analyzers.iter().enumerate() {
        let o = Overlay {
            beats: tc.draw(gs::booleans()).then(|| grid(8, i as u32)),
            phrases: tc.draw(gs::booleans()).then(phrases),
            waveform: tc.draw(gs::booleans()).then(|| Bands(vec![[i as u8; 3]; 4])),
            cover: tc.draw(gs::booleans()).then(|| vec![i as u8; 4]),
        };
        if !o.is_empty() {
            overlays.put(&audio, a, &o).unwrap();
        }
        kept.push(o);
    }
    // Each part: chosen for neither (left out), for the first, for the second, or turned off.
    let mut chosen = PartsChosen::new();
    for part in AnalysisPart::ALL {
        match tc.draw(gs::integers::<u8>().max_value(3)) {
            0 => {}
            3 => {
                chosen.insert(part, None);
            }
            i => {
                chosen.insert(part, Some(analyzers[usize::from(i) - 1].clone()));
            }
        }
    }
    let has = |o: &Overlay, part: AnalysisPart| match part {
        AnalysisPart::Grid => o.beats.is_some(),
        AnalysisPart::Phrases => o.phrases.is_some(),
        AnalysisPart::Waveform => o.waveform.is_some(),
        AnalysisPart::Cover => o.cover.is_some(),
    };
    let fallback = tc.draw(gs::booleans());
    let from = |part: AnalysisPart| -> Option<usize> {
        let candidates = match chosen.get(&part) {
            None => vec![0, 1],
            Some(None) => vec![],
            Some(Some(a)) => {
                let i = analyzers.iter().position(|x| x == a).unwrap();
                if fallback { vec![i, 1 - i] } else { vec![i] }
            }
        };
        candidates.into_iter().find(|&i| has(&kept[i], part))
    };
    let shown = overlays.first(&audio, &analyzers, &chosen, fallback);
    let named = |i: Option<usize>| i.map(|i| analyzers[i].clone());
    assert_eq!(shown.beats_from, named(from(AnalysisPart::Grid)));
    assert_eq!(shown.phrases_from, named(from(AnalysisPart::Phrases)));
    assert_eq!(shown.waveform_from, named(from(AnalysisPart::Waveform)));
    assert_eq!(shown.cover_from, named(from(AnalysisPart::Cover)));
    assert_eq!(shown.overlay.cover, from(AnalysisPart::Cover).and_then(|i| kept[i].cover.clone()));
    assert_eq!(shown.overlay.beats, from(AnalysisPart::Grid).and_then(|i| kept[i].beats.clone()));
    assert_eq!(shown.overlay.waveform, from(AnalysisPart::Waveform).and_then(|i| kept[i].waveform.clone()));
    assert_eq!(shown.phrases_grid, from(AnalysisPart::Phrases).and_then(|i| kept[i].beats.clone()));
}

/// A manifest declaring a structured field needs the `analysis` feature: one whose plugin says it
/// hasn't it is refused as it starts.
#[test]
fn structured_fields_need_the_analysis_feature() {
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &["--without", "analysis"])], Options::default());
    let e = f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap_err();
    assert!(failure(e).contains("it says it doesn't have the analysis feature, which its manifest needs"));
}

/// An operation's analysis edit takes `analysis:plan`, and gives its waveform as a file in its
/// scratch folder, which the host reads as it plans.
#[test]
fn an_operations_analysis_edit_takes_analysis_plan() {
    let plan = |f: &Fixture, edit: Value| {
        let params = json!({ "name": "x", "edits": [edit], "blobs": { "wave.bands": [1, 2, 3] } });
        f.plugins.plan_op("echo", "playlist", params, f.context(), Some(&f.vault), &Ctx::silent())?.plan()
    };
    let without = Fixture::echo();
    let file = common::library(&without.drive).tracks[0].file_path.clone();
    let wave = json!({ "op": "set_analysis", "track": file, "waveform": { "blob": "wave.bands" } });
    let e = failure(plan(&without, wave.clone()).unwrap_err());
    assert!(e.contains("its edit 0 needs the analysis:plan capability, which it doesn't have"), "{e}");
    let with = Fixture::new(|dir| vec![spec(dir, &with_capabilities(&["analysis:plan"]), &[])], Options::default());
    // Read from the file into the plan: the edit gives the waveform staged.
    let planned = plan(&with, wave).unwrap();
    let Edit::SetAnalysis { analysis, .. } = &planned.plan.recorded[0] else { panic!("{:?}", planned.plan.recorded) };
    assert!(matches!(analysis.waveform, Some(locallibrary::analysis_edit::WaveSource::Staged(_))), "{analysis:?}");
    let given = json!({ "op": "set_analysis", "track": file, "waveform": { "base64": "AQID" } });
    let e = failure(plan(&with, given).unwrap_err());
    assert!(e.contains("its edit 0 gives a waveform otherwise than as a file in its scratch folder"), "{e}");
    let beats = json!({ "op": "set_analysis", "track": file, "beats": grid(8, 0) });
    let planned = plan(&with, beats).unwrap();
    let analysis = NewAnalysis { beats: Some(grid(8, 0)), ..Default::default() };
    assert_eq!(planned.plan.recorded[0], Edit::SetAnalysis { track: file, analysis });
}

/// What a track's drive lacks is drawn from what analyzers kept, each part from the first with
/// it: a grid where it has none, phrases where it has none (no `PSSI`: rekordbox's always win)
/// on the grid they count, waveforms where it has none. What the drive has stays, and it says
/// what it put in.
#[hegel::test(test_cases = 100)]
fn prop_what_the_drive_lacks_is_drawn_from_the_overlay(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::anlz::TrackAnalysis;
    use locallibrary::fields::Overlay;
    use locallibrary::fields::overlay::{Filled, Shown};
    let has = |tc: &hegel::TestCase| tc.draw(gs::booleans());
    let drive_grid = grid(32, 10);
    let drive = TrackAnalysis {
        beats: if has(&tc) { drive_grid.clone() } else { Vec::new() },
        structure: has(&tc).then(phrases),
        preview: has(&tc).then(|| Bands(vec![[1, 1, 1]]).waveform(None)),
        ..Default::default()
    };
    let own_grid = if has(&tc) { drive_grid.clone() } else { grid(32, 0) };
    let (a, b) = (heard(), Analyzer { analyzer: "other".into(), ..heard() });
    let overlay = Overlay {
        beats: has(&tc).then(|| own_grid.clone()),
        phrases: has(&tc).then(phrases),
        waveform: has(&tc).then(|| Bands(vec![[9, 9, 9]; 300])),
        cover: None,
    };
    let from = |given: bool| given.then(|| if has(&tc) { a.clone() } else { b.clone() });
    let shown = Shown {
        beats_from: from(overlay.beats.is_some()),
        phrases_from: from(overlay.phrases.is_some()),
        phrases_grid: overlay.beats.clone(),
        waveform_from: from(overlay.waveform.is_some()),
        cover_from: None,
        overlay: overlay.clone(),
    };
    let mut filled = drive.clone();
    let said = shown.fill(&mut filled);

    let grid_in = drive.beats.is_empty() && overlay.beats.is_some();
    assert_eq!(filled.beats, if grid_in { own_grid.clone() } else { drive.beats.clone() });
    let counts = overlay.beats.as_ref().is_none_or(|own| *own == filled.beats);
    let phrases_in = drive.structure.is_none() && overlay.phrases.is_some() && counts;
    assert_eq!(filled.structure.is_some(), drive.structure.is_some() || phrases_in);
    let wave_in = overlay.waveform.is_some() && (drive.preview.is_none() || drive.detail.is_none());
    match &drive.preview {
        Some(p) => assert_eq!(filled.preview.as_ref(), Some(p)),
        None => assert_eq!(filled.preview.as_ref().map(|p| p.columns.len()), wave_in.then_some(1200)),
    }
    assert_eq!(
        filled.detail.as_ref().map(|d| (d.columns.len(), d.columns_per_sec)),
        wave_in.then_some((300, Some(150.0)))
    );
    let waves = overlay.waveform.is_some();
    let put_in = Filled {
        grid: grid_in,
        phrases: phrases_in,
        preview: waves && drive.preview.is_none(),
        detail: waves && drive.detail.is_none(),
        cover: false,
    };
    assert_eq!(said, put_in, "it says what it put in");
}

/// Any grid and waveform an analyzer answers are kept as given (the waveform put at 150 columns a
/// second, as long), and planned onto the tracks as given, each with its BPM.
#[hegel::test(test_cases = 6)]
fn prop_any_structured_answer_is_kept_and_planned_as_given(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let n = tc.draw(gs::integers::<usize>().min_value(1).max_value(64));
    let mut time = 0;
    let beats: Vec<Beat> = (0..n)
        .map(|i| {
            time += tc.draw(gs::integers::<u32>().min_value(1).max_value(900));
            let bpm = f64::from(tc.draw(gs::integers::<u16>().min_value(6_000).max_value(18_000))) / 100.0;
            Beat { beat_number: (i % 4) as u16 + 1, bpm, time_ms: time }
        })
        .collect();
    let columns = tc.draw(gs::integers::<usize>().min_value(1).max_value(400));
    let bytes: Vec<u8> = tc.draw(gs::vecs(gs::integers::<u8>()).min_size(3 * columns).max_size(3 * columns));
    let rate = tc.draw(gs::sampled_from(vec![75.0, 150.0, 300.0]));
    let answer = json!({
        "grid": beats,
        "wave": { "blob": "w.bands", "columns_per_sec": rate },
        "blobs": { "w.bands": bytes },
    });
    let tracks = f.hear_all(&[answer.clone(), answer]);
    let analyzed = f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
    assert_eq!(analyzed.analyzed, 2, "{:?}", analyzed.failures);
    let kept = OverlayStore::in_vault(&f.vault).get(&f.audio(&tracks[0]), &heard()).unwrap();
    assert_eq!(kept.beats.as_ref(), Some(&beats));
    assert_eq!(kept.waveform, anlz::at_detail_rate(&Bands::unpack(&bytes).unwrap(), rate).ok());
    let planned = f.apply_analysis(&[AnalysisPart::Grid], true).unwrap();
    let grids: Vec<Option<&Vec<Beat>>> = planned
        .plan
        .recorded
        .iter()
        .filter_map(|e| match e {
            Edit::SetAnalysis { analysis, .. } => Some(analysis.beats.as_ref()),
            _ => None,
        })
        .collect();
    assert_eq!(grids, [Some(&beats), Some(&beats)]);
}

/// What an analyzer kept reads back as it was put, for the audio file as it is now (changed, it
/// has nothing kept), and is drawn from the first analyzer with each part. Names that aren't a
/// plugin's, an analyzer's or a version are refused, an audio file that isn't there keeps
/// nothing, and a stored overlay that's damaged reads as none.
#[hegel::test(test_cases = 100)]
fn prop_overlays_read_back_as_kept_and_refuse_what_isnt_theirs(tc: hegel::TestCase) {
    use hegel::generators as gs;
    use locallibrary::fields::Overlay;
    let dir = tempfile::tempdir().unwrap();
    let vault = Vault::open_or_init(dir.path().join("vault")).unwrap();
    let overlays = OverlayStore::in_vault(&vault);
    let audio = dir.path().join("a.mp3");
    std::fs::write(&audio, b"audio").unwrap();
    let drawn = || {
        let columns = tc.draw(gs::binary().max_size(30));
        Overlay {
            beats: tc.draw(gs::optional(gs::integers::<usize>().max_value(40))).map(|n| grid(n, 0)),
            phrases: tc.draw(gs::booleans()).then(phrases),
            waveform: tc.draw(gs::booleans()).then(|| Bands(columns.as_chunks().0.to_vec())),
            cover: tc.draw(gs::optional(gs::binary().max_size(30))),
        }
    };
    let (first, second) = (drawn(), drawn());
    let other = Analyzer { analyzer: "other".into(), ..heard() };
    let stored = || {
        walkdir::WalkDir::new(vault.root().join("cache/overlay"))
            .into_iter()
            .flatten()
            .filter(|e| e.file_type().is_file())
            .count()
    };
    match tc.draw(gs::integers::<u8>().max_value(3)) {
        0 => {
            let bad = tc.draw(gs::sampled_from(vec!["", ".hidden", "a/b", "a b", "..", "é"]));
            let named = match tc.draw(gs::integers::<u8>().max_value(2)) {
                0 => Analyzer { plugin: bad.into(), ..heard() },
                1 => Analyzer { analyzer: bad.into(), ..heard() },
                _ => Analyzer { version: bad.into(), ..heard() },
            };
            let e = overlays.put(&audio, &named, &first).unwrap_err().to_string();
            assert_eq!(e, format!("{bad:?} isn't a plugin id, version or analyzer"));
            assert_eq!(stored(), 0);
        }
        1 => {
            let gone = dir.path().join("gone.mp3");
            assert_eq!(overlays.put(&gone, &heard(), &first).unwrap_err().code(), "not_found");
            assert_eq!(overlays.get(&gone, &heard()), None);
            assert_eq!(stored(), 0);
        }
        2 => {
            overlays.put(&audio, &heard(), &first).unwrap();
            let file = walkdir::WalkDir::new(vault.root().join("cache/overlay"))
                .into_iter()
                .flatten()
                .find(|e| e.file_type().is_file())
                .unwrap();
            let bytes = std::fs::read(file.path()).unwrap();
            let keep = tc.draw(gs::integers::<usize>().max_value(bytes.len() - 1));
            std::fs::write(file.path(), &bytes[..keep]).unwrap();
            assert_eq!(overlays.get(&audio, &heard()), None);
        }
        _ => {
            overlays.put(&audio, &heard(), &first).unwrap();
            overlays.put(&audio, &other, &second).unwrap();
            assert_eq!(overlays.get(&audio, &heard()).as_ref(), Some(&first));
            let shown = overlays.first(&audio, &[heard(), other.clone()], &PartsChosen::new(), true);
            let pick = |mine: bool, theirs: bool| match (mine, theirs) {
                (true, _) => Some(heard()),
                (false, true) => Some(other.clone()),
                _ => None,
            };
            assert_eq!(shown.beats_from, pick(first.beats.is_some(), second.beats.is_some()));
            assert_eq!(shown.phrases_from, pick(first.phrases.is_some(), second.phrases.is_some()));
            assert_eq!(shown.waveform_from, pick(first.waveform.is_some(), second.waveform.is_some()));
            let beats = if first.beats.is_some() { &first.beats } else { &second.beats };
            assert_eq!(&shown.overlay.beats, beats);
            // A changed audio file has nothing kept.
            std::fs::write(&audio, b"another take").unwrap();
            assert_eq!(overlays.get(&audio, &heard()), None);
        }
    }
}

/// Writing what an analyzer kept is refused, before anything's planned, when it isn't asked for
/// anything, when the analyzer doesn't work out what's asked, and for an analyzer, a plugin, a
/// drive or a track that isn't there.
#[hegel::test(test_cases = 12)]
fn prop_writing_an_analysis_is_refused_for_what_isnt_there(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let parts = tc.draw(gs::vecs(gs::sampled_from(AnalysisPart::WRITTEN.to_vec())).min_size(1).max_size(3));
    let req = ApplyAnalysis {
        plugin: Some("echo".into()),
        analyzer: Some("heard".into()),
        drive: "USB".into(),
        parts: parts.clone(),
        tracks: None,
        overwrite: tc.draw(gs::booleans()),
    };
    let (req, code) = match tc.draw(gs::integers::<u8>().max_value(5)) {
        0 => (ApplyAnalysis { parts: Vec::new(), ..req }, "invalid"),
        1 => (ApplyAnalysis { analyzer: Some("size".into()), ..req }, "invalid"),
        2 => (ApplyAnalysis { analyzer: Some("unheard".into()), ..req }, "not_found"),
        3 => (ApplyAnalysis { plugin: Some("nobody".into()), ..req }, "not_found"),
        4 => (ApplyAnalysis { drive: "NOWHERE".into(), ..req }, "not_found"),
        _ => {
            let id = tc.draw(gs::integers::<u32>().min_value(10_000));
            (ApplyAnalysis { tracks: Some(vec![id]), ..req }, "not_found")
        }
    };
    let e = f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err();
    assert_eq!(e.code(), code, "{e}");
    if req.analyzer.as_deref() == Some("size") {
        assert_eq!(e.to_string(), format!("File size works out no {}", parts[0].name()));
    }
}

/// A waveform an analyzer says is slower than a day's worth of columns fails the track, saying
/// so, rather than being pooled out to fill memory, and keeps nothing of it.
#[hegel::test(test_cases = 6)]
fn prop_waveforms_over_a_day_fail_the_track(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let columns = tc.draw(gs::integers::<usize>().min_value(1).max_value(100));
    let rate = tc.draw(gs::floats::<f64>().min_value(f64::MIN_POSITIVE).max_value(1e-5));
    let answer = json!({
        "wave": { "blob": "w.bands", "columns_per_sec": rate },
        "blobs": { "w.bands": vec![7u8; 3 * columns] },
    });
    let tracks = f.hear_all(&[answer]);
    let analyzed = f.plugins.analyze("echo", "heard", "USB", Some(&[tracks[0].id]), &f.vault, &Ctx::silent()).unwrap();
    let error = &analyzed.failures[0].error;
    assert!(error.ends_with(&format!("its wave: {columns} columns at {rate} a second run over a day")), "{error}");
    assert_eq!(OverlayStore::in_vault(&f.vault).get(&f.audio(&tracks[0]), &heard()), None);
}

/// Any beat grid, phrases and waveform an analyzer answers are kept as it gave them (nulls and an
/// empty grid as nothing), or fail the track, saying why, keeping nothing: a beat out of its bar,
/// of a tempo out of range or not after the one before, a waveform whose file isn't there or
/// isn't three bytes a column.
#[hegel::test(test_cases = 20)]
fn prop_any_structured_answer_is_kept_or_fails_the_track_saying_why(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let beat = |n: u16, bpm: f64, ms: u32| Beat { beat_number: n, bpm, time_ms: ms };
    let wave = |blob: &str| json!({ "blob": blob, "columns_per_sec": 150.0 });
    let columns = tc.draw(gs::integers::<usize>().min_value(1).max_value(200));
    let packed = Bands((0..columns).map(|i| [i as u8, 7, 9]).collect()).pack();
    let (answer, why): (Value, Option<String>) = match tc.draw(gs::integers::<u8>().max_value(6)) {
        0 => {
            let grid = tc.draw(gs::sampled_from(vec![json!(null), json!([])]));
            (json!({ "grid": grid, "phrases": null, "wave": null, "tempo": 1 }), None)
        }
        1 => (json!({ "phrases": phrases() }), None),
        2 => {
            let n = tc.draw(hegel::one_of!(gs::just(0u16), gs::integers::<u16>().min_value(5)));
            (
                json!({ "grid": [beat(1, 120.0, 0), beat(n, 120.0, 500)] }),
                Some(format!("its grid: beat 2 is beat {n} of its bar: 1-4")),
            )
        }
        3 => {
            let bpm = tc.draw(hegel::one_of!(
                gs::floats::<f64>().min_value(0.0).max_value(0.004),
                gs::floats::<f64>().min_value(655.36).max_value(1e9)
            ));
            (
                json!({ "grid": [beat(1, bpm, 0)] }),
                Some(format!("its grid: beat 1's tempo, {bpm} BPM, isn't 0.01-655.35")),
            )
        }
        4 => {
            let ms = tc.draw(gs::integers::<u32>().max_value(10_000));
            let back = tc.draw(gs::integers::<u32>().max_value(ms));
            (
                json!({ "grid": [beat(1, 120.0, ms), beat(2, 120.0, back)] }),
                Some("its grid: beat 2 isn't after the one before it".into()),
            )
        }
        5 => (json!({ "wave": wave("gone.bands") }), Some("its wave: its file \"gone.bands\" isn't there".into())),
        _ => {
            let mut bytes = tc.draw(gs::binary().max_size(40));
            if !bytes.is_empty() && bytes.len().is_multiple_of(3) {
                bytes.pop();
            }
            let answer = json!({ "wave": wave("w.bands"), "blobs": { "w.bands": bytes } });
            (answer, Some("its wave isn't three bytes a column, at least one column".into()))
        }
    };
    // The other track's answer is always kept: a grid and a waveform.
    let kept = json!({ "grid": grid(8, 0), "wave": wave("w.bands"), "blobs": { "w.bands": packed } });
    let tracks = f.hear_all(&[answer.clone(), kept]);
    let analyzed = f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
    let overlays = OverlayStore::in_vault(&f.vault);
    let (first, second) = (overlays.get(&f.audio(&tracks[0]), &heard()), overlays.get(&f.audio(&tracks[1]), &heard()));
    let second = second.unwrap();
    assert_eq!((second.beats, second.waveform.map(|w| w.0.len())), (Some(grid(8, 0)), Some(columns)));
    match why {
        Some(why) => {
            assert_eq!((analyzed.analyzed, analyzed.failed), (1, 1));
            let error = &analyzed.failures[0].error;
            assert!(error.contains(&why), "{error}");
            assert_eq!(first, None);
        }
        None => {
            assert_eq!((analyzed.analyzed, analyzed.failed), (2, 0), "{:?}", analyzed.failures);
            let phrases = answer.get("phrases").filter(|p| !p.is_null()).map(|_| phrases());
            assert_eq!(first.map(|o| o.phrases), phrases.map(Some), "nothing to keep, nothing kept");
        }
    }
}

/// For any of what an analyzer kept for each track (a grid like the drive's or another, phrases,
/// a waveform, or nothing yet: the track failed it or it answered none of them), parts asked for,
/// overwriting or not, of every track or one, and a track's files as rekordbox wrote them or
/// without its colour overview and band gains: the plan writes to each track just what's asked
/// that it gives, over what the track has only when overwriting, and phrases only on the grid they
/// count, saying what it left out and why; applied, the drive has what it planned.
#[hegel::test(test_cases = 50)]
fn prop_any_kept_analysis_is_planned_as_asked_and_left_out_as_said(tc: hegel::TestCase) {
    use crate::analysis_edit::strip_colour_overview;
    use hegel::generators as gs;
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let device = locallibrary::Device::open_export(&f.drive).unwrap();
    let tracks = common::library(&f.drive).tracks;
    let own = grid(64, 25);
    let mut answers = Vec::new();
    // Each track's: analysed, its answer's grid, phrases and waveform, its files taking one.
    let mut drawn = Vec::new();
    for t in &tracks {
        let on_drive = anlz::load(&device, t).beats;
        let analysed = tc.draw(gs::weighted_booleans(0.8));
        let beats = tc.draw(gs::sampled_from(vec![None, Some(on_drive), Some(own.clone())]));
        let (phrased, waved) = (tc.draw(gs::weighted_booleans(0.7)), tc.draw(gs::booleans()));
        // rekordbox's files, or ones without its colour overview and band gains: either takes one.
        if tc.draw(gs::booleans()) {
            strip_colour_overview(&f.drive, t);
        }
        let mut answer = json!({ "grid": beats, "tempo": 120.0 });
        if phrased {
            answer["phrases"] = json!(phrases());
        }
        if waved {
            answer["wave"] = json!({ "blob": "w.bands", "columns_per_sec": 150.0 });
            answer["blobs"] = json!({ "w.bands": Bands(vec![[1, 2, 3]; 300]).pack() });
        }
        // An audio file that isn't the answer's JSON fails the track: nothing kept for it.
        answers.push(if analysed { answer } else { json!("not an answer") });
        drawn.push((analysed, beats, phrased, waved));
    }
    f.hear_all(&answers);
    f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
    let device = locallibrary::Device::open_export(&f.drive).unwrap();
    let before: Vec<_> = tracks.iter().map(|t| anlz::load(&device, t)).collect();

    let mut parts: Vec<AnalysisPart> =
        AnalysisPart::WRITTEN.into_iter().filter(|_| tc.draw(gs::weighted_booleans(0.6))).collect();
    if parts.is_empty() {
        parts.push(tc.draw(gs::sampled_from(AnalysisPart::WRITTEN.to_vec())));
    }
    let overwrite = tc.draw(gs::weighted_booleans(0.7));
    let only = tc.draw(gs::optional(gs::integers::<usize>().max_value(tracks.len() - 1)));
    let req = ApplyAnalysis {
        plugin: Some("echo".into()),
        analyzer: Some("heard".into()),
        drive: "USB".into(),
        parts: parts.clone(),
        tracks: only.map(|i| vec![tracks[i].id]),
        overwrite,
    };
    let planned = f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap();

    let wants = |p| parts.contains(&p);
    let (mut unanalysed, mut had, mut other_grid) = (0, 0, 0);
    // Each written track's new grid and phrases.
    let mut written: Vec<(usize, Option<Vec<Beat>>, bool, bool)> = Vec::new();
    for (i, (analysed, beats, phrased, waved)) in drawn.iter().enumerate() {
        if only.is_some_and(|o| o != i) {
            continue;
        }
        // An answer with none of them keeps no overlay: the plan has nothing of it.
        if !analysed || (beats.is_none() && !phrased && !waved) {
            unanalysed += 1;
            continue;
        }
        let drive = &before[i];
        let mut take = |wanted: bool, given: bool, has: bool| {
            had += usize::from(wanted && given && !overwrite && has);
            wanted && given && (overwrite || !has)
        };
        let grid_in = take(wants(AnalysisPart::Grid), beats.is_some(), !drive.beats.is_empty());
        let ends_with = if grid_in { beats.clone().unwrap() } else { drive.beats.clone() };
        let counts = beats.as_ref().is_none_or(|b| *b == ends_with);
        let phrases_asked = take(wants(AnalysisPart::Phrases), *phrased, drive.structure.is_some());
        other_grid += usize::from(phrases_asked && !counts);
        let phrases_in = phrases_asked && counts;
        let wave_in = take(wants(AnalysisPart::Waveform), *waved, drive.preview.is_some() || drive.detail.is_some());
        let grid_changes = grid_in && ends_with != drive.beats;
        let phrases_change = phrases_in && drive.structure != Some(phrases());
        if grid_changes || phrases_change || wave_in {
            written.push((i, grid_in.then_some(ends_with), phrases_in, wave_in));
        }
    }
    let what: Vec<&str> = AnalysisPart::ALL.into_iter().filter(|p| wants(*p)).map(AnalysisPart::name).collect();
    assert_eq!(
        planned.summary[0],
        format!("write the {} from Heard to {} track(s)", what.join(" and "), written.len())
    );
    let yet = format!("{unanalysed} track(s) aren't analysed by Heard yet");
    assert_eq!(planned.warnings.contains(&yet), unanalysed > 0, "{:?}", planned.warnings);
    let kept = format!("{had} of what's asked the tracks have already, kept: overwrite to replace it");
    assert_eq!(planned.warnings.contains(&kept), had > 0, "{:?}", planned.warnings);
    let counted =
        format!("{other_grid} track(s)' phrases left out: they count the beats of Heard's grid, not the track's");
    assert_eq!(planned.warnings.contains(&counted), other_grid > 0, "{:?}", planned.warnings);
    assert!(planned.warnings.iter().all(|w| !w.contains("track(s) left out, e.g. ")), "{:?}", planned.warnings);
    let set: Vec<(&String, &NewAnalysis)> = planned
        .plan
        .recorded
        .iter()
        .filter_map(|e| match e {
            Edit::SetAnalysis { track, analysis } => Some((track, analysis)),
            _ => None,
        })
        .collect();
    assert_eq!(set.len(), written.len());
    for ((track, analysis), (i, beats, phrases_in, wave_in)) in set.iter().zip(&written) {
        assert_eq!(*track, &tracks[*i].file_path);
        assert_eq!(
            (&analysis.beats, analysis.phrases.is_some(), analysis.waveform.is_some()),
            (beats, *phrases_in, *wave_in)
        );
    }
    assert_eq!(planned.noop, written.is_empty());
    if written.is_empty() {
        return;
    }
    planned.apply(None, &Ctx::silent()).unwrap();
    let device = locallibrary::Device::open_export(&f.drive).unwrap();
    let after = common::library(&f.drive).tracks;
    for (i, beats, phrases_in, wave_in) in &written {
        let a = anlz::load(&device, &after[*i]);
        assert_eq!(&a.beats, beats.as_ref().unwrap_or(&before[*i].beats));
        if beats.as_ref() == Some(&own) {
            assert_eq!(after[*i].bpm, 120.0);
        }
        // Phrases not written keep their times on a new grid.
        match (&before[*i].structure, &a.structure) {
            _ if *phrases_in => assert_eq!(a.structure, Some(phrases())),
            (Some(was), Some(now)) if a.beats != before[*i].beats => {
                common::phrases_keep_their_times(&before[*i].beats, was, &a.beats, now);
            }
            (was, now) => assert_eq!(now, was),
        }
        if *wave_in {
            let detail = a.detail.unwrap();
            assert_eq!((detail.columns.len(), detail.columns_per_sec), (300, Some(150.0)));
        }
    }
}

/// How a drive can be one no edit is planned for: one not known here, one whose library can't be
/// read, one whose journal of edits can't be read, and an archive drive.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Unplannable {
    Unknown,
    Library,
    Journal,
    Archive,
}

impl Unplannable {
    pub(super) const ALL: [Unplannable; 4] =
        [Unplannable::Unknown, Unplannable::Library, Unplannable::Journal, Unplannable::Archive];

    /// Makes `f`'s drive so (but for `Unknown`, which names another): the drive to name, and what
    /// planning an edit on it fails with (its error's code).
    pub(super) fn make(self, f: &Fixture) -> (&'static str, &'static str) {
        match self {
            Unplannable::Unknown => ("ELSEWHERE", "not_found"),
            Unplannable::Library => {
                std::fs::write(f.drive.join(paths::EXPORT_PDB), "damaged").unwrap();
                ("USB", "parse")
            }
            Unplannable::Journal => {
                std::fs::write(f.drive.join(paths::STATE_DIR).join("edits.json"), "damaged").unwrap();
                ("USB", "parse")
            }
            Unplannable::Archive => {
                let role = api::SetRole { drive: "USB".into(), role: Some("archive".into()) };
                api::drive_role(&f.vault, &role).unwrap();
                ("USB", "conflict")
            }
        }
    }
}

/// For any drive no edit is planned for, applying an analyzer's analysis to it fails saying why,
/// whatever parts are asked for.
#[hegel::test(test_cases = 1)]
fn prop_applying_analysis_to_a_drive_nothing_is_planned_for_fails(tc: hegel::TestCase) {
    for how in Unplannable::ALL {
        prop_applying_analysis_to_a_drive_nothing_is_planned_for_fails_case(&tc, how);
    }
}

/// [`prop_applying_analysis_to_a_drive_nothing_is_planned_for_fails`] for one `how`.
#[hegel::test_helper]
fn prop_applying_analysis_to_a_drive_nothing_is_planned_for_fails_case(tc: &hegel::TestCase, how: Unplannable) {
    use hegel::generators as gs;
    let parts: Vec<AnalysisPart> = tc.draw(gs::subsequences(AnalysisPart::WRITTEN.to_vec()).min_size(1));
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let (drive, code) = how.make(&f);
    let req = ApplyAnalysis {
        plugin: Some("echo".into()),
        analyzer: Some("heard".into()),
        drive: drive.into(),
        parts,
        tracks: None,
        overwrite: tc.draw(gs::booleans()),
    };
    let e = f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err();
    assert_eq!(e.code(), code, "{how:?}: {e}");
}

/// What a run of the `heard` analyzer meets.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Meets {
    /// A field it doesn't declare.
    Undeclared,
    /// A beat grid without beats.
    NoBeats,
    /// A waveform in a file that isn't in its scratch folder.
    NoWaveform,
    /// The vault's columns can't be kept (a file where their folder goes).
    NoColumns,
    /// The vault's beat grids can't be kept.
    NoOverlay,
    /// Run again over what it kept.
    Again,
    /// An analyzer the plugin doesn't have.
    Unknown,
    /// A drive not known here.
    Elsewhere,
    /// A drive whose library can't be read.
    Unreadable,
    /// A plugin that can't be started.
    Unstarted,
    /// An analyzer failing on an empty audio file, naming it.
    Empty,
}

/// For any track the `heard` analyzer runs on, and what it meets: a field it doesn't declare
/// or a waveform that isn't there fails the track (and only it), saying why; a grid without
/// beats is no grid; a vault that can't keep what it worked out, an analyzer or drive that isn't
/// there, a library that can't be read or a plugin that can't start fail the run. Run again,
/// it works the track out over what it kept. Its parts of a view, sent as any request's may be,
/// change nothing.
#[hegel::test(test_cases = 1)]
fn prop_an_analyzer_run_fails_a_track_or_the_run_saying_why(tc: hegel::TestCase) {
    for meets in [
        Meets::Undeclared,
        Meets::NoBeats,
        Meets::NoWaveform,
        Meets::NoColumns,
        Meets::NoOverlay,
        Meets::Again,
        Meets::Unknown,
        Meets::Elsewhere,
        Meets::Unreadable,
        Meets::Unstarted,
        Meets::Empty,
    ] {
        prop_an_analyzer_run_fails_a_track_or_the_run_saying_why_case(&tc, meets);
    }
}

/// [`prop_an_analyzer_run_fails_a_track_or_the_run_saying_why`] for one `meets`.
#[hegel::test_helper]
fn prop_an_analyzer_run_fails_a_track_or_the_run_saying_why_case(tc: &hegel::TestCase, meets: Meets) {
    use hegel::generators as gs;
    let f = Fixture::new(
        |dir| {
            let order = json!({ "name": "order", "title": "Order", "version": "1", "fields": { "a": "integer", "b": "integer" } });
            let manifest = crate::manifests::adding(&structured(), "/contributes/analyzers", order);
            let mut s = spec(dir, &manifest, &["--partials"]);
            if meets == Meets::Unstarted {
                s.launch.program = dir.join("no-such-program");
            }
            vec![s]
        },
        Options::default(),
    );
    let answer = match meets {
        Meets::Undeclared => json!({ "loudness": 1 }),
        Meets::NoBeats => json!({ "grid": [] }),
        Meets::NoWaveform => json!({ "wave": { "blob": "none.bands", "columns_per_sec": 75.0 } }),
        Meets::NoOverlay => json!({ "grid": grid(8, 25) }),
        _ => json!({ "tempo": tc.draw(gs::integers::<u8>().min_value(60)) }),
    };
    let t = f.hear_all(&[answer])[0].clone();
    let cache = f.vault.root().join("cache");
    std::fs::create_dir_all(&cache).unwrap();
    let (mut analyzer, mut drive) = ("heard", "USB");
    match meets {
        Meets::NoColumns => std::fs::write(cache.join("fields"), "").unwrap(),
        Meets::NoOverlay => std::fs::write(cache.join("overlay"), "").unwrap(),
        Meets::Unknown => analyzer = "nope",
        Meets::Empty => {
            analyzer = "order";
            std::fs::write(f.audio(&t), "").unwrap();
        }
        Meets::Elsewhere => drive = "ELSEWHERE",
        Meets::Unreadable => std::fs::write(f.drive.join(paths::EXPORT_PDB), "damaged").unwrap(),
        _ => {}
    }
    let ids = [t.id];
    let ran = match meets {
        Meets::Again => {
            f.plugins.analyze("echo", analyzer, drive, Some(&ids), &f.vault, &Ctx::silent()).unwrap();
            f.plugins.analyze_again("echo", analyzer, drive, Some(&ids), &f.vault, &Ctx::silent())
        }
        _ => f.plugins.analyze("echo", analyzer, drive, Some(&ids), &f.vault, &Ctx::silent()),
    };
    match meets {
        Meets::Empty => {
            let ran = ran.unwrap();
            assert_eq!(ran.failures[0].error, format!("{} is empty (the Echo plugin)", t.file_path));
        }
        Meets::Undeclared | Meets::NoWaveform => {
            let ran = ran.unwrap();
            assert_eq!((ran.analyzed, ran.failed), (0, 1));
            let why = match meets {
                Meets::Undeclared => "its field loudness isn't one heard declares",
                _ => "its wave: its file \"none.bands\" isn't there",
            };
            assert!(ran.failures[0].error.contains(why), "{}", ran.failures[0].error);
        }
        Meets::NoBeats | Meets::Again => {
            let ran = ran.unwrap();
            assert_eq!((ran.analyzed, ran.failed), (1, 0));
            let audio = f.audio(&t);
            assert_eq!(OverlayStore::in_vault(&f.vault).get(&audio, &heard()).and_then(|o| o.beats), None);
        }
        Meets::Unknown | Meets::Elsewhere => assert_eq!(ran.unwrap_err().code(), "not_found"),
        Meets::Unreadable => assert_eq!(ran.unwrap_err().code(), "parse"),
        Meets::Unstarted => {
            let e = failure(ran.unwrap_err());
            assert!(e.starts_with("the Echo plugin failed: it couldn't be started: "), "{e}");
        }
        Meets::NoColumns | Meets::NoOverlay => assert_eq!(ran.unwrap_err().code(), "io", "{meets:?}"),
    }
}

/// For any part asked of an analyzer that works out none (`size`) or isn't there, or of a track
/// the drive doesn't have, nothing is planned, saying so; a waveform is written to a track whose
/// files can take it (no colour waveforms), and never to one whose analysis files are gone; cancelled, planning stops; and a grid written once is, written again over itself, left
/// out as the track has it already.
#[hegel::test(test_cases = 1)]
fn prop_applying_analysis_refuses_stops_or_leaves_out_what_it_has(tc: hegel::TestCase) {
    for case in 0..=6 {
        prop_applying_analysis_refuses_stops_or_leaves_out_what_it_has_case(&tc, case);
    }
}

/// Whether `edit` writes a track's waveform.
fn writes_a_waveform(edit: &Edit) -> bool {
    matches!(edit, Edit::SetAnalysis { analysis, .. } if analysis.waveform.is_some())
}

/// [`prop_applying_analysis_refuses_stops_or_leaves_out_what_it_has`] for one `case`.
#[hegel::test_helper]
fn prop_applying_analysis_refuses_stops_or_leaves_out_what_it_has_case(tc: &hegel::TestCase, case: u8) {
    use hegel::generators as gs;
    let f = Fixture::new(|dir| vec![spec(dir, &structured(), &[])], Options::default());
    let part = tc.draw(gs::sampled_from(AnalysisPart::WRITTEN.to_vec()));
    match case {
        0 => {
            for part in AnalysisPart::WRITTEN {
                let req = ApplyAnalysis {
                    plugin: Some("echo".into()),
                    analyzer: Some("size".into()),
                    drive: "USB".into(),
                    parts: vec![part],
                    tracks: None,
                    overwrite: false,
                };
                let e = f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err();
                assert_eq!(e.to_string(), format!("File size works out no {}", part.name()));
            }
        }
        1 => {
            let cancel = locallibrary::CancelToken::new();
            cancel.cancel();
            let req = ApplyAnalysis {
                plugin: Some("echo".into()),
                analyzer: Some("heard".into()),
                drive: "USB".into(),
                parts: vec![part],
                tracks: None,
                overwrite: false,
            };
            let ctx = Ctx::new(&locallibrary::progress::NoProgress, cancel);
            assert!(matches!(f.plugins.plan_apply_analysis(&req, &f.vault, &ctx), Err(Error::Cancelled)));
        }
        3 => {
            let req = ApplyAnalysis {
                plugin: Some("echo".into()),
                analyzer: Some("heard".into()),
                drive: "USB".into(),
                parts: vec![part],
                tracks: Some(vec![999_999]),
                overwrite: false,
            };
            assert_eq!(f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err().code(), "not_found");
        }
        6 => {
            let t = f.hear_all(&[answer(64, 300)])[0].clone();
            f.plugins.analyze("echo", "heard", "USB", Some(&[t.id]), &f.vault, &Ctx::silent()).unwrap();
            // Without rekordbox's colour waveforms (its .EXT and .2EX), which can't be worked out
            // from one.
            let dat = paths::to_fs(&f.drive, &paths::key(&t.analyze_path));
            for ext in ["EXT", "2EX"] {
                let _ = std::fs::remove_file(dat.with_extension(ext));
            }
            let planned = f.apply_analysis(&[AnalysisPart::Waveform], true).unwrap();
            assert!(planned.plan.recorded.iter().any(writes_a_waveform), "{:?}", planned.warnings);
        }
        5 => {
            let t = f.hear_all(&[answer(8, 300)])[0].clone();
            f.plugins.analyze("echo", "heard", "USB", Some(&[t.id]), &f.vault, &Ctx::silent()).unwrap();
            let device = locallibrary::Device::open(&f.drive).unwrap();
            let dat = paths::to_fs(&f.drive, &paths::key(&t.analyze_path));
            for ext in ["DAT", "EXT", "2EX"] {
                let _ = std::fs::remove_file(dat.with_extension(ext));
            }
            assert!(anlz::load(&device, &t).preview.is_none());
            let req = ApplyAnalysis {
                plugin: Some("echo".into()),
                analyzer: Some("heard".into()),
                drive: "USB".into(),
                parts: vec![AnalysisPart::Waveform],
                tracks: Some(vec![t.id]),
                overwrite: false,
            };
            let planned = f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap();
            assert!(!planned.plan.recorded.iter().any(writes_a_waveform), "{:?}", planned.summary);
            assert!(!planned.warnings.is_empty(), "{:?}", planned.summary);
        }
        4 => {
            let req = ApplyAnalysis {
                plugin: Some("echo".into()),
                analyzer: Some("nope".into()),
                drive: "USB".into(),
                parts: vec![part],
                tracks: None,
                overwrite: false,
            };
            assert_eq!(f.plugins.plan_apply_analysis(&req, &f.vault, &Ctx::silent()).unwrap_err().code(), "not_found");
        }
        _ => {
            f.hear_all(&[json!({ "grid": grid(64, 25) })]);
            f.plugins.analyze("echo", "heard", "USB", None, &f.vault, &Ctx::silent()).unwrap();
            let once = f.apply_analysis(&[AnalysisPart::Grid], true).unwrap();
            assert!(!once.noop);
            once.apply(None, &Ctx::silent()).unwrap();
            assert!(f.apply_analysis(&[AnalysisPart::Grid], true).unwrap().noop, "as the track has it");
        }
    }
}
