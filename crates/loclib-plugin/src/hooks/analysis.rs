//! Feature `analysis`: an analyzer's structured outputs, fields of type `beats` (a beat grid),
//! `phrases` (a song structure), `waveform` (three bands, in a blob) and `cover` (an image, in a
//! blob), answered with its other fields from `track/analyze`. The host keeps them apart from the
//! columns, draws them where a track's drive has none (a cover where it has none saved), and writes
//! them to the tracks' analysis files only when asked.
//!
//! No method of its own: every plugin the SDK serves has it, and a host without it refuses a
//! manifest declaring such a field.

use loclib_model::analysis::{Beat, SongStructure};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::manifest::invalid;
use crate::{Feature, FieldType, FieldValue, Manifest, ManifestError};

pub(crate) const FEATURE: Feature = Feature {
    name: "analysis",
    methods: &[],
    sends: &[],
    contributed: |m| m.contributes.analyzers.iter().any(|a| a.fields.values().any(|t| t.is_structured())),
};

/// A `waveform` field's value: a file in the request's scratch folder holding three bytes a
/// column, its lows, mids and highs, 0-255 ([`loclib_model::analysis::Bands`] packed), and how
/// many columns a second of audio it has.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct WaveformBlob {
    /// The file's name in the request's scratch folder.
    pub blob: String,
    /// How many columns it has for each second of audio: finite and more than 0.
    pub columns_per_sec: f64,
}

/// The widest and tallest image, in pixels, the host reads from a plugin (a cover, a view's
/// image): a larger one is refused without being decoded.
pub const IMAGE_MAX_SIDE: u32 = 8192;
/// The most memory, in bytes, the host lets a plugin's image take decoded: one needing more is
/// refused.
pub const IMAGE_MAX_DECODED: u64 = 256 << 20;
/// The smallest cover, in pixels a side, the host takes, as with any artwork.
pub const COVER_MIN_SIDE: u32 = 16;

/// `bytes` decoded as the host decodes a plugin's image: refused without being decoded
/// ([`image::ImageError::Limits`]) when wider or taller than [`IMAGE_MAX_SIDE`], or needing more
/// than [`IMAGE_MAX_DECODED`].
#[cfg(feature = "image")]
#[cfg_attr(docsrs, doc(cfg(feature = "image")))]
pub fn decode_image(bytes: &[u8]) -> image::ImageResult<image::DynamicImage> {
    let mut limits = image::Limits::default();
    (limits.max_image_width, limits.max_image_height) = (Some(IMAGE_MAX_SIDE), Some(IMAGE_MAX_SIDE));
    limits.max_alloc = Some(IMAGE_MAX_DECODED);
    let mut reader = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format()?;
    reader.limits(limits);
    reader.decode()
}

/// A `cover` field's value: a file in the request's scratch folder holding an image (a JPEG or a
/// PNG, say: one the host can read, within [`IMAGE_MAX_SIDE`], [`IMAGE_MAX_DECODED`] and
/// [`COVER_MIN_SIDE`]), which the host makes a square JPEG of.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
// A waveform's blob isn't one.
#[serde(deny_unknown_fields)]
pub struct CoverBlob {
    /// The file's name in the request's scratch folder.
    pub blob: String,
}

/// A structured field's value, as its type says.
#[derive(Debug, Clone, PartialEq)]
pub enum Output {
    /// A `beats` field's beat grid.
    Beats(Vec<Beat>),
    /// A `phrases` field's song structure.
    Phrases(SongStructure),
    /// A `waveform` field's file and how many columns a second it has.
    Waveform(WaveformBlob),
    /// A `cover` field's file.
    Cover(CoverBlob),
}

impl Output {
    /// `value` as a field of type `kind` holds it (none for null: nothing to report), or why it
    /// isn't one.
    pub fn of(kind: FieldType, value: &FieldValue) -> Result<Option<Output>, String> {
        if *value == FieldValue::Null {
            return Ok(None);
        }
        let json = serde_json::to_value(value).expect("a field's value is JSON");
        let parsed = match kind {
            FieldType::Beats => serde_json::from_value(json).map(Output::Beats),
            FieldType::Phrases => serde_json::from_value(json).map(Output::Phrases),
            FieldType::Waveform => serde_json::from_value(json).map(Output::Waveform),
            FieldType::Cover => serde_json::from_value(json).map(Output::Cover),
            _ => return Err(format!("{kind:?} isn't a structured field's type")),
        };
        let out = parsed.map_err(|e| e.to_string())?;
        match &out {
            Output::Waveform(w) if !(w.columns_per_sec.is_finite() && w.columns_per_sec > 0.0) => {
                Err(format!("a waveform's columns a second, {}, aren't more than 0", w.columns_per_sec))
            }
            _ => Ok(Some(out)),
        }
    }
}

impl FieldValue {
    /// A `beats` field's value.
    pub fn beats(beats: &[Beat]) -> FieldValue {
        FieldValue::Structured(serde_json::to_value(beats).expect("beats are JSON"))
    }

    /// A `phrases` field's value.
    pub fn phrases(phrases: &SongStructure) -> FieldValue {
        FieldValue::Structured(serde_json::to_value(phrases).expect("phrases are JSON"))
    }

    /// A `waveform` field's value: the file `blob` names in the scratch folder.
    pub fn waveform(blob: impl Into<String>, columns_per_sec: f64) -> FieldValue {
        let w = WaveformBlob { blob: blob.into(), columns_per_sec };
        FieldValue::Structured(serde_json::to_value(w).expect("a waveform's blob is JSON"))
    }

    /// A `cover` field's value: the image `blob` names in the scratch folder.
    pub fn cover(blob: impl Into<String>) -> FieldValue {
        let c = CoverBlob { blob: blob.into() };
        FieldValue::Structured(serde_json::to_value(c).expect("a cover's blob is JSON"))
    }
}

/// An analyzer has at most one structured field of each type.
pub(crate) fn validate(m: &Manifest) -> Result<(), ManifestError> {
    for (i, a) in m.contributes.analyzers.iter().enumerate() {
        for kind in [FieldType::Beats, FieldType::Phrases, FieldType::Waveform, FieldType::Cover] {
            let mut named = a.fields.iter().filter(|(_, t)| **t == kind);
            if let (Some(_), Some((second, _))) = (named.next(), named.next()) {
                let kind = serde_json::to_value(kind).unwrap_or_default();
                let message = format!("another field is its {} already", kind.as_str().unwrap_or("?"));
                return Err(invalid(format!("contributes.analyzers[{i}].fields.{second}"), message));
            }
        }
    }
    Ok(())
}
