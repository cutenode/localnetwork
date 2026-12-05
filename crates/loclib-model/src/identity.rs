//! One key per track that says two tracks are the same across libraries, published records and
//! other apps' plays (teal.fm's), without a file path: the recording's MusicBrainz ID, else its
//! ISRC, else its artists and title (with what tells its version apart, like "Extended Mix")
//! normalized the way teal.fm's ingester does, so our tracks and teal's group alike.
//!
//! The website keeps a TypeScript copy (`apps/web/src/lib/track-identity.ts`). Both are tested
//! against the same cases (`identity/cases.json`), so they can't drift apart.

use unicode_normalization::UnicodeNormalization;

/// The prefix teal.fm writes MusicBrainz IDs with (`mbid:<uuid>`), and the one an ID's key has.
pub const MBID_PREFIX: &str = "mbid:";

/// `value` as a bare, lowercase MusicBrainz ID, written bare or with [`MBID_PREFIX`] in any case.
/// `None` when it isn't a hyphenated UUID.
pub fn bare_mbid(value: &str) -> Option<String> {
    let lower = value.to_ascii_lowercase();
    let id = lower.strip_prefix(MBID_PREFIX).unwrap_or(&lower);
    let groups: Vec<&str> = id.split('-').collect();
    let is_uuid = groups.iter().map(|g| g.len()).eq([8, 4, 4, 4, 12])
        && groups.iter().all(|g| g.bytes().all(|b| b.is_ascii_hexdigit()));
    is_uuid.then(|| id.to_string())
}

/// `value` as an ISRC key: 12 ASCII letters or digits, in capitals. The website's set script
/// checks an ISRC the same way.
fn isrc(value: &str) -> Option<String> {
    let is_isrc = value.len() == 12 && value.bytes().all(|b| b.is_ascii_alphanumeric());
    is_isrc.then(|| value.to_ascii_uppercase())
}

/// A name as teal.fm compares it: accents taken off (NFD, then without U+0300 to U+036F), only
/// letters, digits and spaces kept, lowercased, and each run of whitespace one space.
pub fn normalize_name(name: &str) -> String {
    let stripped: String = name.nfd().filter(|c| !('\u{300}'..='\u{36f}').contains(c)).collect();
    let kept: String = stripped.nfc().filter(|c| c.is_alphanumeric() || c.is_whitespace()).collect();
    kept.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The key a track is known by everywhere: `mbid:<uuid>` for a recording MusicBrainz ID, else
/// `isrc:<ISRC>`, else `name:` and its normalized artists (each one, sorted, so their order
/// doesn't count, a comma apart), title and discriminant, a newline apart. Normalizing leaves
/// neither in a name, so `["Daft Punk"]` and `["Daft", "Punk"]` key apart. `None` when none of
/// those identify it: no ID, and no title or no artist once normalized.
///
/// `artists` are the names a credit splits into ([`crate::model::artist_credits`] for a credit
/// line, or teal's `artists`), so "A feat. B" and a play crediting A and B are one track.
pub fn track_key(
    recording_mbid: Option<&str>,
    isrc_code: Option<&str>,
    artists: &[&str],
    title: &str,
    discriminant: Option<&str>,
) -> Option<String> {
    if let Some(id) = recording_mbid.and_then(bare_mbid) {
        return Some(format!("{MBID_PREFIX}{id}"));
    }
    if let Some(code) = isrc_code.and_then(isrc) {
        return Some(format!("isrc:{code}"));
    }
    let title = normalize_name(title);
    let mut names: Vec<String> = artists.iter().map(|a| normalize_name(a)).filter(|a| !a.is_empty()).collect();
    if title.is_empty() || names.is_empty() {
        return None;
    }
    names.sort();
    let discriminant = discriminant.map(normalize_name).unwrap_or_default();
    Some(format!("name:{}\n{title}\n{discriminant}", names.join(",")))
}

#[cfg(test)]
mod tests;
