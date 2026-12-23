//! A plugin held back by its flags: its manifest's `flag` while that's off, its `kill_switch` while
//! that's on (see [`crate::flags`]). Checked when a command first reaches the plugin, and again
//! once the flags cache's answer is due, so a kill switch reaches a host that runs for days
//! (`watch`, the sidecar, the player) within the hour, as it reaches every other check. Listing
//! plugins never waits on the network.

use std::sync::Mutex;

use chrono::{DateTime, Utc};

use super::Plugins;
use super::process::Plugin;
use crate::vault::Vault;
use crate::{Result, flags, lock};

impl Plugins {
    /// Refused while the plugin `plugin`'s flags leave it out, saying why (see
    /// `Plugin::held_back`): for what would only fail later, as a schedule turned on does.
    pub fn held_back(&self, plugin: &str, vault: &Vault) -> Result<()> {
        self.slot(plugin)?.held_back(Some(vault))
    }

    /// Why the plugin `plugin`'s flags would leave it out, as `vault`'s flags cache last knew,
    /// never asking the website (`plugin list`): it's checked for real when a command reaches it.
    pub fn held_back_as_known(&self, plugin: &str, vault: Option<&Vault>) -> Result<Option<String>> {
        Ok(self.slot(plugin)?.held_back_as_known(vault))
    }
}

/// Which of its flags leaves a plugin out, by key.
#[derive(Clone)]
enum Hold {
    Off(String),
    Paused(String),
}

/// What a plugin's flags last said, and until when that stands.
#[derive(Default)]
pub(super) struct Held(Mutex<Option<(Option<Hold>, DateTime<Utc>)>>);

impl Plugin {
    /// Refused while the plugin is left out, saying why: as [`flags::check`] answers with `vault`'s
    /// cache (without one, every flag is off), kept until that answer is due again.
    pub(crate) fn held_back(&self, vault: Option<&Vault>) -> Result<()> {
        self.held_back_at(vault, loclib_model::timestamp::now())
    }

    fn held_back_at(&self, vault: Option<&Vault>, now: DateTime<Utc>) -> Result<()> {
        let mut held = lock(&self.held.0);
        let hold = match &*held {
            Some((hold, until)) if now < *until => hold.clone(),
            _ => {
                let (hold, until) = self.ask_flags(vault, now);
                *held = until.map(|until| (hold.clone(), until));
                hold
            }
        };
        let id = &self.manifest.id;
        match hold {
            None => Ok(()),
            Some(Hold::Off(key)) => {
                Err(flags::off(&key, format!("the {id} plugin isn't available yet (its flag {key} is off)")))
            }
            Some(Hold::Paused(key)) => {
                Err(flags::off(&key, format!("the {id} plugin is paused for now (its kill switch {key} is on)")))
            }
        }
    }

    /// What its flags say now, and until when that stands (`None`: ask again next time).
    fn ask_flags(&self, vault: Option<&Vault>, now: DateTime<Utc>) -> (Option<Hold>, Option<DateTime<Utc>>) {
        let Some(vault) = vault else { return (self.manifest.flag.clone().map(Hold::Off), None) };
        let mut until = Some(DateTime::<Utc>::MAX_UTC);
        let mut on = |key: &str| {
            let (on, due) = flags::check_until(vault.root(), key, now);
            until = until.min(due);
            on
        };
        let off = self.manifest.flag.clone().filter(|k| !on(k)).map(Hold::Off);
        let paused = self.manifest.kill_switch.clone().filter(|k| on(k)).map(Hold::Paused);
        (off.or(paused), until)
    }

    /// What `plugin list` says of its flags, from what the vault's cache last knew, never asking
    /// the website: why it would be left out, if it would.
    fn held_back_as_known(&self, vault: Option<&Vault>) -> Option<String> {
        let on = |key: &str| vault.is_some_and(|s| flags::known(s.root(), key));
        if let Some(key) = self.manifest.flag.as_deref().filter(|k| !on(k)) {
            return Some(format!("not available yet (its flag {key} is off, as last known)"));
        }
        let key = self.manifest.kill_switch.as_deref().filter(|k| on(k))?;
        Some(format!("paused for now (its kill switch {key} is on, as last known)"))
    }
}

#[cfg(test)]
mod tests;
