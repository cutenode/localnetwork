//! What each player, all-in-one system and mixer reads ([`loclib_equipment`], whose docs say
//! where each value comes from), and the models a DJ plays on, remembered in the vault.
//!
//! The exFAT lists `disks` and `format` show are the table's ([`exfat_list`], [`no_exfat_list`]),
//! and [`crate::format::players`] has why [`MBR_MAX`], MBR's 2 TiB, is the largest drive players
//! use.

use indexmap::IndexMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub use loclib_equipment::*;

/// The models a DJ plays on, kept in the vault (`players.json`) so `check` uses them when no
/// `--players` are given: a list per export, and a default for drives of any other export.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Remembered {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub default: Vec<String>,
    #[serde(default, skip_serializing_if = "IndexMap::is_empty")]
    pub exports: IndexMap<Uuid, Vec<String>>,
}

impl Remembered {
    /// The models for a drive of `export`, and whether they're that export's own (rather than
    /// the default).
    pub fn for_export(&self, export: Option<Uuid>) -> (&[String], bool) {
        match export.and_then(|id| self.exports.get(&id)) {
            Some(models) => (models, true),
            None => (&self.default, false),
        }
    }

    /// The models a check of a drive of `export` uses: the export's own, else the default.
    pub fn to_check(&self, export: Option<Uuid>) -> &[String] {
        export.and_then(|id| self.exports.get(&id)).filter(|m| !m.is_empty()).unwrap_or(&self.default)
    }

    /// Every model remembered, the default's first, each once.
    pub fn models(&self) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for m in self.default.iter().chain(self.exports.values().flatten()) {
            if !out.contains(m) {
                out.push(m.clone());
            }
        }
        out
    }
}

#[cfg(test)]
mod tests;
