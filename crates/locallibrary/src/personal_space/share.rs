//! Sharing a set with the DJ's managers before it's published. The personal space is the DJ's
//! alone, so a shared set is a copy: the `dj.set` record publishing it would write now, and the
//! DJ's notes, as a [`lexicon::SET_DRAFT`] in the DJ's repo in their backstage, a space under
//! Local Network's root account keyed like their performer space, which every current manager of
//! their press kits reads, as the website keeps press kit drafts. Sharing it again replaces the
//! copy; [`unshare`] deletes it. Publishing is still the DJ's.

use schemars::JsonSchema;
use serde::Serialize;
use serde_json::json;

use crate::atmosphere::personal_space::{backstage, delete_in, put_in};
use crate::atmosphere::{self, lexicon};
use crate::profile::ProfilePrefs;
use crate::publish;
use crate::sets::SetBook;
use crate::vault::Vault;
use crate::{Result, flags};

/// A set shared, or no longer shared.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
pub struct Shared {
    /// The set's id.
    pub set: String,
    /// The backstage it's in, or was.
    pub backstage: String,
    /// It was taken back out.
    pub removed: bool,
}

/// The account to write as, once the release flag says spaces may be used.
fn account(vault: &Vault) -> Result<atmosphere::AccountInfo> {
    flags::require(vault.root(), flags::keys::ATMOSPHERE_PERSONAL_SPACE, "sharing sets with your managers")?;
    atmosphere::status(vault.root())?.ok_or_else(atmosphere::not_signed_in)
}

/// Shares the set `query` (as `sets` commands name one) with the managers of the DJ whose
/// performer space is `performer` (its `at:space` URI), in their backstage.
pub fn share(vault: &Vault, query: &str, performer: &str) -> Result<Shared> {
    let backstage = backstage(performer)?;
    let info = account(vault)?;
    let book = SetBook::load(vault)?;
    let set = book.find(query)?;
    let unnamed = set.unnamed(&[], &ProfilePrefs::load(vault)?)?;
    let now = loclib_model::timestamp::now();
    let record = publish::set_record(set, &unnamed.positions, None, now);
    lexicon::validate(lexicon::SET, &record)?;
    let mut draft =
        json!({ "$type": lexicon::SET_DRAFT, "set": record, "sharedAt": loclib_model::timestamp::format(now) });
    if let Some(notes) = set.notes.as_deref().filter(|n| !n.trim().is_empty()) {
        draft["notes"] = notes.into();
    }
    put_in(vault.root(), &info.did, &backstage, lexicon::SET_DRAFT, &set.id, &draft)?;
    Ok(Shared { set: set.id.clone(), backstage, removed: false })
}

/// Takes the set `query` back out of the backstage of the DJ whose performer space is `performer`.
pub fn unshare(vault: &Vault, query: &str, performer: &str) -> Result<Shared> {
    let backstage = backstage(performer)?;
    let info = account(vault)?;
    let book = SetBook::load(vault)?;
    let set = book.find(query)?;
    delete_in(vault.root(), &info.did, &backstage, lexicon::SET_DRAFT, &set.id)?;
    Ok(Shared { set: set.id.clone(), backstage, removed: true })
}
