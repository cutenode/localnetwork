//! The player's keys and the account: publishing `keybinds.json` as the account's keybinds record,
//! reading someone's (yours, on another computer) from Local Network's directory, and what to do
//! with yours right after signing in. Each makes network requests, so the player runs them on a
//! worker thread.

use std::path::Path;

use crate::atmosphere::directory::{self, Fetched};
use crate::atmosphere::repo::{self, Resolved};
use crate::atmosphere::{self, lexicon};
use crate::keybinds::{self, Keybinds};
use crate::publish::{self, Published};
use crate::{Error, Result};

/// Someone's published keys.
#[derive(Debug, Clone, PartialEq)]
pub struct KeybindsFetched {
    pub from: Resolved,
    pub uri: String,
    pub theirs: Keybinds,
    /// What the record holds that this version can't read, left out (see
    /// [`Keybinds::from_record`]).
    pub skipped: Vec<String>,
}

/// What [`keybinds_after_sign_in`] found, and did.
#[derive(Debug, Clone, PartialEq)]
pub enum AfterSignIn {
    /// The account has none published. `published_here`: there were keys set here, not taken
    /// down ([`keybinds::kept_off`]), so they're published now.
    NonePublished { published_here: bool },
    /// No keys are set here, so the account's are: written to `keybinds.json`.
    Loaded(Keybinds),
    /// The account's are the ones set here.
    Same,
    /// Keys are set here and the account's differ: which to keep is the user's to choose.
    Differs(KeybindsFetched),
    /// Publishing isn't [`publish::available`] yet, so nothing was read or written.
    Unavailable,
}

/// Publish `keybinds.json` as the signed-in account's keybinds record (written only when it
/// changes what's published, and only over the version Local Network's directory has). Refused
/// while publishing isn't [`publish::available`], before the plan reads the directory. Keys taken
/// down ([`keybinds::kept_off`]) aren't kept off any longer once this publishes them.
pub fn keybinds_publish(vault_root: &Path) -> Result<Published> {
    publish::available(vault_root)?;
    let record = keybinds::load(vault_root)?.to_record(loclib_model::timestamp::now());
    let plan = publish::plan(vault_root, lexicon::KEYBINDS, "self", record)?;
    let published = publish::apply(vault_root, &plan)?;
    keybinds::keep_off(vault_root, false)?;
    Ok(published)
}

/// The keybinds record of the account at `did`, as Local Network's directory has it.
fn published(did: &str) -> Result<Option<(Fetched, Keybinds, Vec<String>)>> {
    let Some(fetched) = directory::get_record(did, lexicon::KEYBINDS, "self")? else { return Ok(None) };
    let (theirs, skipped) = Keybinds::from_record(&fetched.value)?;
    Ok(Some((fetched, theirs, skipped)))
}

/// The keys `handle_or_did` published, read through Local Network's directory, never their data
/// server. Refused while publishing isn't [`publish::available`] at `vault_root`.
pub fn keybinds_fetch(vault_root: &Path, handle_or_did: &str) -> Result<KeybindsFetched> {
    publish::available(vault_root)?;
    let from = repo::resolve(handle_or_did)?;
    let Some((fetched, theirs, skipped)) = published(&from.did)? else {
        return Err(Error::NotFound(format!(
            "keys published by {} (Local Network's directory doesn't have any)",
            from.name()
        )));
    };
    Ok(KeybindsFetched { from, uri: fetched.uri, theirs, skipped })
}

/// Right after signing in: have the directory read the account's earlier records, then compare
/// the account's published keys with the ones set here (see [`AfterSignIn`]). While publishing
/// isn't available, it does neither.
pub fn keybinds_after_sign_in(vault_root: &Path) -> Result<AfterSignIn> {
    let info = atmosphere::status(vault_root)?.ok_or_else(atmosphere::not_signed_in)?;
    if publish::available(vault_root).is_err() {
        return Ok(AfterSignIn::Unavailable);
    }
    // Without it the directory may not have keys published before it kept them; a publish then
    // can't land over them, since it names the version it replaces.
    directory::request_index(vault_root, &info)?;
    let here = keybinds::load(vault_root)?;
    let Some((fetched, theirs, skipped)) = published(&info.did)? else {
        let published_here = !here.keys.is_empty() && !keybinds::kept_off(vault_root);
        if published_here {
            keybinds_publish(vault_root)?;
        }
        return Ok(AfterSignIn::NonePublished { published_here });
    };
    if here.readable() == theirs.readable() {
        return Ok(AfterSignIn::Same);
    }
    if here.keys.is_empty() {
        keybinds::save(vault_root, &theirs)?;
        return Ok(AfterSignIn::Loaded(theirs));
    }
    let from = Resolved { did: info.did, handle: info.handle };
    Ok(AfterSignIn::Differs(KeybindsFetched { from, uri: fetched.uri, theirs, skipped }))
}
