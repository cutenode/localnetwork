//! Sharing a set with the DJ's managers before it's published. The personal space is the DJ's
//! alone, so a shared set is a copy: the `dj.set` record publishing it would write now, and the
//! DJ's notes, as a [`lexicon::SET_DRAFT`] in the DJ's repo in their project's backstage, a space
//! under Local Network's root account that every current manager of the project reads. Sharing it
//! again replaces the copy; [`unshare`] deletes it. Publishing is still the DJ's.

use chrono::Utc;
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::json;

use crate::atmosphere::personal_space::{backstage, delete_in, put_in};
use crate::atmosphere::{self, lexicon};
use crate::profile::ProfilePrefs;
use crate::publish;
use crate::sets::SetBook;
use crate::store::Store;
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
fn account(store: &Store) -> Result<atmosphere::AccountInfo> {
    flags::require(store.root(), flags::keys::ATMOSPHERE_PERSONAL_SPACE, "sharing sets with your managers")?;
    atmosphere::status(store.root())?.ok_or_else(atmosphere::not_signed_in)
}

/// Shares the set `query` (as `sets` commands name one) with the managers of `project` (its
/// `at://` URI) in its backstage.
pub fn share(store: &Store, query: &str, project: &str) -> Result<Shared> {
    let backstage = backstage(project)?;
    let info = account(store)?;
    let book = SetBook::load(store)?;
    let set = book.find(query)?;
    let unnamed = set.unnamed(&[], &ProfilePrefs::load(store)?)?;
    let now = Utc::now();
    let record = publish::set_record(set, &unnamed.positions, None, now);
    lexicon::validate(lexicon::SET, &record)?;
    let mut draft = json!({ "$type": lexicon::SET_DRAFT, "set": record, "sharedAt": now.to_rfc3339() });
    if let Some(notes) = set.notes.as_deref().filter(|n| !n.trim().is_empty()) {
        draft["notes"] = notes.into();
    }
    put_in(store.root(), &info.did, &backstage, lexicon::SET_DRAFT, &set.id, &draft)?;
    Ok(Shared { set: set.id.clone(), backstage, removed: false })
}

/// Takes the set `query` back out of `project`'s backstage.
pub fn unshare(store: &Store, query: &str, project: &str) -> Result<Shared> {
    let backstage = backstage(project)?;
    let info = account(store)?;
    let book = SetBook::load(store)?;
    let set = book.find(query)?;
    delete_in(store.root(), &info.did, &backstage, lexicon::SET_DRAFT, &set.id)?;
    Ok(Shared { set: set.id.clone(), backstage, removed: true })
}
