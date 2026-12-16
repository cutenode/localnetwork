//! A track's analysis as players show it: the beat grid, cues, waveforms and phrases, decoded from
//! wherever they're stored (loclib-anlz reads them from rekordbox's ANLZ files), and rekordbox's
//! hot cue palette.

use serde::{Deserialize, Serialize};

/// One beat of a track's beat grid.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Beat {
    /// Position in the bar, 1-4.
    pub beat_number: u16,
    /// The tempo at this beat, in beats per minute.
    pub bpm: f64,
    /// When the beat falls, in milliseconds from the start of the track.
    pub time_ms: u32,
}

/// A cue point: a hot cue, a memory cue or a loop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct Cue {
    /// `None` for memory cues; `Some(0)` = hot cue A, `Some(1)` = B, ...
    pub hot_cue: Option<u8>,
    /// Where it is (where a loop starts), in milliseconds from the start of the track.
    pub start_ms: u32,
    /// End of the loop, for loops.
    pub end_ms: Option<u32>,
    /// Its comment, empty when it has none. Only the extended list has it.
    pub comment: String,
    /// Its colour as the file stores it, 8-bit RGB: `None` when the file stores none (or black).
    /// Only the extended list has it.
    pub color: Option<[u8; 3]>,
    /// A memory cue's or loop's colour: a row of rekordbox's colour table (1 pink ... 8 purple,
    /// as [`crate::model::TrackColor`]), 0 for none. Only the extended list has it.
    pub color_id: u8,
    /// A loop's length in beats as rekordbox stored it, numerator and denominator (4/1, 1/2),
    /// when it was set on the grid. Only the extended list has it.
    #[cfg_attr(feature = "schemars", schemars(with = "Option<LoopBeats>"))]
    pub loop_beats: Option<(u16, u16)>,
    /// A loop that plays round by itself once playback reaches it (rekordbox's active loop). Only
    /// the basic list has it.
    #[serde(default)]
    pub active_loop: bool,
}

crate::labelled_tuple! {
    /// A loop's length in beats as a fraction, `[numerator, denominator]`: `[4, 1]` is 4 beats,
    /// `[1, 2]` half a beat. Only describes `loop_beats` in the schema; the code uses the pair.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub struct LoopBeats {
        /// The top of the fraction: 4 in 4/1.
        pub numerator: u16,
        /// The bottom of the fraction: 2 in 1/2.
        pub denominator: u16,
    }
}

/// One drawn layer of a waveform column.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct WaveLayer {
    /// 0.0-1.0 of the waveform's full height.
    pub height: f32,
    /// Its colour, 8-bit RGB.
    pub color: [u8; 3],
}

/// One column of a waveform: a back layer and a (shorter, brighter) front layer drawn over it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct WaveColumn {
    /// Drawn first, behind `front`.
    pub back: WaveLayer,
    /// Drawn over `back`. Of zero height when the column has one layer (blue waveforms, the colour
    /// detail one).
    pub front: WaveLayer,
}

/// Which kind of rekordbox waveform a [`Waveform`] was made from, which decides how it's drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
#[non_exhaustive]
pub enum WaveformStyle {
    /// Monochrome blue, older players (`PWAV`, `PWV3`).
    Blue,
    /// Colour by frequency content, nexus 2 and later (`PWV4`, `PWV5`).
    Rgb,
    /// Lows, mids and highs drawn over one another, the CDJ-3000's (`PWV6`, `PWV7`), and what
    /// analyzer plugins give ([`Bands`]).
    ThreeBand,
}

/// A waveform as loudness in three bands, each column's lows, mids and highs, 0-255: what an
/// analyzer plugin works out, and what every kind of rekordbox waveform can be made from.
/// Packed (a plugin's blob) it's three bytes a column in that order.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Bands(pub Vec<[u8; 3]>);

impl Bands {
    /// The columns packed, three bytes each (low, mid, high): what [`Bands::unpack`] reads back.
    pub fn pack(&self) -> Vec<u8> {
        self.0.concat()
    }

    /// Packed bytes as columns, if they're whole ones.
    pub fn unpack(bytes: &[u8]) -> Option<Bands> {
        bytes.len().is_multiple_of(3).then(|| Bands(bytes.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()))
    }

    /// `n` columns spanning the same time (a preview's), each band the loudest of the columns
    /// it covers. None makes silent ones; more than there are repeats them.
    pub fn pooled(&self, n: usize) -> Bands {
        let len = self.0.len();
        if len == 0 {
            return Bands(vec![[0; 3]; n]);
        }
        let column = |i: usize| {
            let from = i * len / n;
            // Past `from` (its share is more than nothing) and at most `len` (as `i < n`).
            let to = ((i + 1) * len).div_ceil(n);
            self.0[from..to].iter().fold([0u8; 3], |m, c| [m[0].max(c[0]), m[1].max(c[1]), m[2].max(c[2])])
        };
        Bands((0..n).map(column).collect())
    }

    /// As drawn: each column's two tallest bands, scaled as [`crate::tokens::bands::SCALES`]
    /// says, in their colours, the tallest at the back (a column draws two layers).
    pub fn waveform(&self, columns_per_sec: Option<f64>) -> Waveform {
        use crate::tokens::bands::{HIGH, LOW, MID, SCALES};
        let colors = [LOW, MID, HIGH];
        let columns = self
            .0
            .iter()
            .map(|c| {
                let mut layers: [WaveLayer; 3] = std::array::from_fn(|i| WaveLayer {
                    height: f32::from(c[i]) / 255.0 * SCALES[i],
                    color: colors[i],
                });
                // Stable: of two alike, the lower band stays behind.
                layers.sort_by(|a, b| b.height.total_cmp(&a.height));
                WaveColumn { back: layers[0], front: layers[1] }
            })
            .collect();
        Waveform { style: WaveformStyle::ThreeBand, columns_per_sec, columns }
    }
}

/// A waveform as drawn: columns of two layers each, from the start of the track.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct Waveform {
    /// The kind of waveform it was made from.
    pub style: WaveformStyle,
    /// Columns per second of audio for scrolling (detail) waveforms; `None` for previews, whose
    /// columns span the whole track.
    pub columns_per_sec: Option<f64>,
    /// The columns, from the start of the track.
    pub columns: Vec<WaveColumn>,
}

/// rekordbox's overall classification of a track, which decides how phrases are named.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum Mood {
    /// Phrases are intro, up, down, chorus and outro.
    High,
    /// Phrases are intro, verses 1 to 6, bridge, chorus and outro.
    Mid,
    /// Phrases are intro, verses 1 and 2, bridge, chorus and outro.
    Low,
}

/// What a phrase is, by rekordbox's names for it. The track's [`Mood`] decides which names it uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(rename_all = "snake_case")]
pub enum PhraseKind {
    /// The intro.
    Intro,
    /// Build-ups, in high-mood tracks.
    Up,
    /// Breakdowns, in high-mood tracks.
    Down,
    /// A verse, by its number from 1: up to 6 in mid-mood tracks, 2 in low-mood ones.
    Verse(u8),
    /// A bridge, in mid- and low-mood tracks.
    Bridge,
    /// A chorus.
    Chorus,
    /// The outro.
    Outro,
    /// A kind number rekordbox stored that the track's mood has no name for.
    Unknown(u16),
}

impl PhraseKind {
    /// Its name as rekordbox shows it (`Verse 2`), and `Phrase <n>` for an unknown kind.
    pub fn name(self) -> String {
        match self {
            PhraseKind::Intro => "Intro".into(),
            PhraseKind::Up => "Up".into(),
            PhraseKind::Down => "Down".into(),
            PhraseKind::Verse(n) => format!("Verse {n}"),
            PhraseKind::Bridge => "Bridge".into(),
            PhraseKind::Chorus => "Chorus".into(),
            PhraseKind::Outro => "Outro".into(),
            PhraseKind::Unknown(k) => format!("Phrase {k}"),
        }
    }
}

/// A stretch of beats of one kind in a track's song structure.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct Phrase {
    /// What kind of phrase it is.
    pub kind: PhraseKind,
    /// 1-based beat numbers into the beat grid; the phrase runs up to (not including) `end_beat`.
    pub start_beat: u16,
    /// The 1-based beat the phrase ends at, which isn't part of it.
    pub end_beat: u16,
    /// Beat where a fill-in leads into the next phrase.
    pub fill_beat: Option<u16>,
}

/// rekordbox's phrase analysis (`PSSI`, in `.EXT`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
#[serde(deny_unknown_fields)]
pub struct SongStructure {
    /// The track's mood, which names its phrases.
    pub mood: Mood,
    /// The phrases, in order in rekordbox's files. A plugin's may come in any order.
    pub phrases: Vec<Phrase>,
}

impl SongStructure {
    /// How many beats of a grid `grid_beats` long each of the phrases' beats is: 1, or 2 where
    /// rekordbox counted the phrases at half tempo. It does on some fast tracks (seen from 141 BPM
    /// up) and says so nowhere: their phrases end halfway through the grid, and doubled they end
    /// with it. The latest end of those that end after they start decides, in any order: rekordbox
    /// keeps its phrases in order, but a plugin's needn't.
    pub fn beat_scale(&self, grid_beats: usize) -> usize {
        let ends = self.phrases.iter().filter(|p| p.end_beat > p.start_beat).map(|p| usize::from(p.end_beat));
        let Some(end) = ends.max() else { return 1 };
        let doubled = 2 * end - 1;
        if doubled <= grid_beats + 1 && doubled * 10 >= grid_beats * 9 { 2 } else { 1 }
    }

    /// A phrase's 1-based `beat` as an index into the grid, at `scale` ([`Self::beat_scale`]).
    pub fn grid_index(beat: u16, scale: usize) -> usize {
        usize::from(beat).saturating_sub(1) * scale
    }

    /// How many bars of four of the grid's beats `phrase` runs, at `scale`.
    pub fn bars(phrase: &Phrase, scale: usize) -> u16 {
        let beats = usize::from(phrase.end_beat.saturating_sub(phrase.start_beat)) * scale;
        u16::try_from(beats.div_ceil(4)).unwrap_or(u16::MAX)
    }
}

/// Everything a player shows about a track, from its analysis files.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
pub struct TrackAnalysis {
    /// The beat grid, empty when there is none.
    pub beats: Vec<Beat>,
    /// Hot cues, memory cues and loops.
    pub cues: Vec<Cue>,
    /// The overview waveform, whose columns span the whole track, if there is one.
    pub preview: Option<Waveform>,
    /// The scrolling waveform, if there is one.
    pub detail: Option<Waveform>,
    /// rekordbox's phrase analysis, if there is one.
    pub structure: Option<SongStructure>,
}

/// The colour rekordbox 7 stores (with colour code 0) for a hot cue left at its default green.
pub const DEFAULT_HOT_CUE_RGB: [u8; 3] = [0x1a, 0xff, 0x00];

/// rekordbox's hot cue palette: the colour of code `i + 1` (as beat-link and rekordcrate list
/// them). The RGB a file stores next to the code is close to, but not always the same as, this.
pub const HOT_CUE_PALETTE: [[u8; 3]; 62] = [
    [0x30, 0x5a, 0xff],
    [0x50, 0x73, 0xff],
    [0x50, 0x8c, 0xff],
    [0x50, 0xa0, 0xff],
    [0x50, 0xb4, 0xff],
    [0x50, 0xb0, 0xf2],
    [0x50, 0xae, 0xe8],
    [0x45, 0xac, 0xdb],
    [0x00, 0xe0, 0xff],
    [0x19, 0xda, 0xf0],
    [0x32, 0xd2, 0xe6],
    [0x21, 0xb4, 0xb9],
    [0x20, 0xaa, 0xa0],
    [0x1f, 0xa3, 0x92],
    [0x19, 0xa0, 0x8c],
    [0x14, 0xa5, 0x84],
    [0x14, 0xaa, 0x7d],
    [0x10, 0xb1, 0x76],
    [0x30, 0xd2, 0x6e],
    [0x37, 0xde, 0x5a],
    [0x3c, 0xeb, 0x50],
    [0x28, 0xe2, 0x14],
    [0x7d, 0xc1, 0x3d],
    [0x8c, 0xc8, 0x32],
    [0x9b, 0xd7, 0x23],
    [0xa5, 0xe1, 0x16],
    [0xa5, 0xdc, 0x0a],
    [0xaa, 0xd2, 0x08],
    [0xb4, 0xc8, 0x05],
    [0xb4, 0xbe, 0x04],
    [0xba, 0xb4, 0x04],
    [0xc3, 0xaf, 0x04],
    [0xe1, 0xaa, 0x00],
    [0xff, 0xa0, 0x00],
    [0xff, 0x96, 0x00],
    [0xff, 0x8c, 0x00],
    [0xff, 0x75, 0x00],
    [0xe0, 0x64, 0x1b],
    [0xe0, 0x46, 0x1e],
    [0xe0, 0x30, 0x1e],
    [0xe0, 0x28, 0x23],
    [0xe6, 0x28, 0x28],
    [0xff, 0x37, 0x6f],
    [0xff, 0x2d, 0x6f],
    [0xff, 0x12, 0x7b],
    [0xf5, 0x1e, 0x8c],
    [0xeb, 0x2d, 0xa0],
    [0xe6, 0x37, 0xb4],
    [0xde, 0x44, 0xcf],
    [0xde, 0x44, 0x8d],
    [0xe6, 0x30, 0xb4],
    [0xe6, 0x19, 0xdc],
    [0xe6, 0x00, 0xff],
    [0xdc, 0x00, 0xff],
    [0xcc, 0x00, 0xff],
    [0xb4, 0x32, 0xff],
    [0xb9, 0x3c, 0xff],
    [0xc5, 0x42, 0xff],
    [0xaa, 0x5a, 0xff],
    [0xaa, 0x72, 0xff],
    [0x82, 0x72, 0xff],
    [0x64, 0x73, 0xff],
];

/// The palette colour of a hot cue colour code (1-62).
pub fn hot_cue_palette(code: u8) -> Option<[u8; 3]> {
    HOT_CUE_PALETTE.get(usize::from(code).checked_sub(1)?).copied()
}

#[cfg(test)]
mod tests;
