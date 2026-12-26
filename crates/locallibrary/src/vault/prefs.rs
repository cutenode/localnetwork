//! What's set for the vault on this computer, kept in the vault's [`PREFS_FILE`]. A vault copy
//! doesn't take it (see [`crate::offsite`]): it's about this computer's disks.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::vault::Vault;
use crate::{Result, fsutil};

/// The file in the vault that [`VaultPrefs`] are kept in.
pub const PREFS_FILE: &str = "vault-prefs.json";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(default, deny_unknown_fields)]
pub struct VaultPrefs {
    /// Whether `pull` makes a track rekordbox's collection holds on the vault's volume a
    /// copy-on-write copy of the collection's file rather than copying the drive's. It takes no
    /// space of its own, but the vault is then no second physical copy of the track, and a first
    /// pull reads every file of the collection that's the size of one on the drive. Off unless
    /// turned on.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub copy_on_write: bool,
    /// Whether the player saves a track's embedded cover into rekordbox's collection when the
    /// collection has none for it, as rekordbox saves one. On unless set to false.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub collection_covers: Option<bool>,
}

impl VaultPrefs {
    pub fn load(vault: &Vault) -> Result<VaultPrefs> {
        Ok(fsutil::read_json_opt(&vault.root().join(PREFS_FILE))?.unwrap_or_default())
    }

    pub fn save(&self, vault: &Vault) -> Result<()> {
        fsutil::write_json_atomic(&vault.root().join(PREFS_FILE), self)
    }

    /// Whether covers are saved into rekordbox's collection ([`VaultPrefs::collection_covers`]).
    pub fn saves_collection_covers(&self) -> bool {
        self.collection_covers != Some(false)
    }
}
