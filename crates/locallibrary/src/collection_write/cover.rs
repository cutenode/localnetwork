//! Saving a track's cover into rekordbox's collection, for a track it has none for (added, not yet
//! analyzed): the player saves the one its file embeds, as rekordbox would on analyzing it. It's
//! one write under ADR 0007's rules, refused while rekordbox or its agent runs rather than kept
//! waiting, as a write of key and tempo is. A track with a cover is never touched, and nothing is
//! written with the vault's `collection_covers` off. Undo doesn't take a cover back (it's what rekordbox
//! would have saved): `collection restore` puts the collection back as the write's backup holds it.

use super::*;
use crate::artwork::Artwork;
use crate::vault::prefs::VaultPrefs;

/// Save `cover` (an image, as a file embeds it) as track `track_id`'s (`djmdContent.ID`) cover in
/// the collection at `db`, read with `key`. Answers whether it was saved: not with the vault's
/// `collection_covers` off, nor for a track with a cover, and then nothing is written.
pub fn save_cover(vault: &Vault, db: &Path, key: &str, track_id: &str, cover: &[u8], ctx: &Ctx<'_>) -> Result<bool> {
    if !VaultPrefs::load(vault)?.saves_collection_covers() {
        return Ok(false);
    }
    let files = Artwork::from_bytes(cover)?.collection_files()?;
    let db = &canonical(db);
    let _lock = lock(vault, ctx)?;
    recover(vault, db, key)?;
    ctx.check()?;
    let target = target(vault, db, key);
    if let Some(why) = wait_for(&target) {
        return Err(loclib_rekordbox_db::Error::Refused(why).into());
    }
    let made = mw::write(&target, |e| e.add_artwork(track_id, &files))?;
    prune_backups(vault, db)?;
    Ok(made.value.is_some())
}
