//! Where a vault keeps its accounts: `accounts.json` in the vault's folder, readable only by the
//! user and left out of its copies, has each account but its tokens (or keys), and the accesses
//! plugins were given to them, changed under `accounts.lock`. Its tokens, or the keys it was signed
//! in to with (`{"keys": {...}}`), are a secret (see [`Place`]): the keychain item
//! `account:<account plugin>:<subject>@<vault id>` of `locallibrary`, or with
//! [`Storage::File`] in `secrets/accounts.json`. Each account's tokens are read and refreshed
//! under a lock of their own, in `accounts/`.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use super::Tokens;
use super::access::{Access, AccountId};
use super::keys::Keys;
use super::restore::AutoRestore;
use crate::error::IoContext;
use crate::fsutil::{self, FileLock};
use crate::hash::Hash;
use crate::keychain::Storage;
use crate::plugin::secrets::{Place, set_secret};
use crate::vault::Vault;
use crate::{Error, Result};

const FILE: &str = "accounts.json";
const LOCK: &str = "accounts.lock";

/// What `accounts.json` keeps: the accounts, the accesses plugins were given to them, those
/// remembered of accounts signed out (see [`super::restore`]), and Automatically Restore Access.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Book {
    #[serde(default)]
    pub accounts: Vec<Kept>,
    #[serde(default)]
    pub accesses: Vec<Access>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remembered: Vec<Access>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub restore_automatically: Vec<AutoRestore>,
}

impl Book {
    /// The account `subject` that `plugin` signed in, if it's kept.
    pub fn account(&self, plugin: &str, subject: &str) -> Option<&Kept> {
        self.accounts.iter().find(|k| k.is(plugin, subject))
    }
}

/// An account as `accounts.json` keeps it: one for each account plugin and subject.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Kept {
    #[serde(rename = "type")]
    pub kind: String,
    /// The account plugin that signed it in, whose client alone refreshes its tokens.
    pub plugin: String,
    /// Its id at the service, as the account type's whoami says it (an integer as its digits).
    pub subject: String,
    pub name: String,
    /// What the service gave, as it names them.
    pub scopes: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[serde(with = "loclib_model::timestamp::OptionalTimestamp")]
    pub expires_at: Option<DateTime<Utc>>,
    /// It's refreshed without signing in again.
    pub refreshes: bool,
    /// When its refresh token runs out, when the service said.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[serde(with = "loclib_model::timestamp::OptionalTimestamp")]
    pub refresh_expires_at: Option<DateTime<Utc>>,
}

impl Kept {
    /// Whether it's the account `subject` that `plugin` signed in.
    pub fn is(&self, plugin: &str, subject: &str) -> bool {
        self.plugin == plugin && self.subject == subject
    }

    /// What `tokens` say of it: what the service gave, when they expire and whether (and till
    /// when) they refresh.
    pub fn note_tokens(&mut self, tokens: &Tokens) {
        self.scopes = tokens.scopes.clone();
        self.expires_at = tokens.expires_at;
        self.refreshes = tokens.refresh_token.is_some();
        self.refresh_expires_at = tokens.refresh_expires_at;
    }

    /// Signed in to with keys: given nothing at the service, never expiring nor refreshed.
    pub fn keyed(&mut self) {
        (self.scopes, self.expires_at, self.refreshes, self.refresh_expires_at) = (Vec::new(), None, false, None);
    }

    /// When it signs itself out, when it does: as its access token expires when it isn't
    /// refreshed, else as its refresh token runs out, when the service said.
    pub fn signs_out(&self) -> Option<DateTime<Utc>> {
        match self.refreshes {
            true => self.refresh_expires_at,
            false => self.expires_at,
        }
    }
}

/// The accounts `vault` keeps, and the accesses to them. Accesses to an account signed out from
/// before signing out removed them are read as remembered.
pub(super) fn read(vault: &Vault) -> Result<Book> {
    let mut book: Book = fsutil::read_json_opt(&vault.root().join(FILE))?.unwrap_or_default();
    let stale = |a: &Access| book.account(&a.account.plugin, &a.account.subject).is_none();
    let gone: Vec<AccountId> = book.accesses.iter().filter(|a| stale(a)).map(|a| a.account.clone()).collect();
    gone.iter().for_each(|account| book.remember(account));
    Ok(book)
}

/// Changes the accounts `vault` keeps and the accesses to them: `f` gets them all, and what it
/// leaves is written back (when it changed anything), read and written under `accounts.lock` as
/// [`Vault::update_drives`] does, so `f` can keep their tokens too.
pub(super) fn update<T>(vault: &Vault, f: impl FnOnce(&mut Book) -> Result<T>) -> Result<T> {
    let _lock = FileLock::wait(&vault.root().join(LOCK))?;
    let mut all = read(vault)?;
    let before = all.clone();
    let out = f(&mut all)?;
    if all != before {
        let mut bytes = serde_json::to_vec_pretty(&all).map_err(|e| Error::invalid(e.to_string()))?;
        bytes.push(b'\n');
        fsutil::write_private(&vault.root().join(FILE), &bytes)?;
    }
    Ok(out)
}

/// Where the tokens of the account `subject` that `plugin` signed in are kept.
pub(super) fn place<'a>(vault: &'a Vault, plugin: &str, subject: &str) -> Place<'a> {
    Place {
        vault,
        service: "locallibrary".into(),
        file: vault.root().join("secrets").join(FILE),
        key: format!("account:{plugin}:{subject}"),
    }
}

/// Keeps `tokens` as those of the account `kept` (only the access and refresh tokens: the rest is
/// the account's), or with `None` forgets them.
pub(super) fn keep(storage: Storage, vault: &Vault, kept: &Kept, tokens: Option<&Tokens>) -> Result<()> {
    let json = tokens
        .map(|t| {
            let only = Tokens {
                access_token: t.access_token.clone(),
                refresh_token: t.refresh_token.clone(),
                expires_at: None,
                refresh_expires_at: None,
                scopes: Vec::new(),
            };
            serde_json::to_string(&only).map_err(|e| Error::invalid(e.to_string()))
        })
        .transpose()?;
    set_secret(storage, &place(vault, &kept.plugin, &kept.subject), json.as_deref())
}

/// Keeps `keys` as what the account `kept` was signed in to with, where its tokens would be.
pub(super) fn keep_keys(storage: Storage, vault: &Vault, kept: &Kept, keys: &Keys) -> Result<()> {
    let json = serde_json::to_string(keys).map_err(|e| Error::invalid(e.to_string()))?;
    set_secret(storage, &place(vault, &kept.plugin, &kept.subject), Some(&json))
}

/// Held while the tokens of the account `subject` that `plugin` signed in are read, refreshed
/// and kept, so two hosts on one vault spend a refresh token once. Its file is named for a hash
/// of the subject, which may have anything in it.
pub(super) fn hold(vault: &Vault, plugin: &str, subject: &str) -> Result<FileLock> {
    let dir = vault.root().join("accounts");
    std::fs::create_dir_all(&dir).at(&dir)?;
    FileLock::wait(&dir.join(format!("{plugin}-{}.lock", Hash::of(subject.as_bytes()).to_hex())))
}
