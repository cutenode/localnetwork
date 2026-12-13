//! The check before a set over one or more drives, and the player models it checks against.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::resolve_drive;
use crate::check::{CheckOptions, CheckReport};
use crate::device::Device;
use crate::equipment::{self, Model};
use crate::error::{Action, Reason};
use crate::op::{Operation, Planned, Probe, Touched};
use crate::progress::Ctx;
use crate::vault::Vault;
use crate::{Error, Result};

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CheckRequest {
    /// The drives going to the set (an export's name: its mounted clones, but archive and retired
    /// ones); the first is the reference the others must match.
    pub drives: Vec<String>,
    #[serde(default, flatten)]
    pub options: CheckOptions,
}

pub fn check(vault: Option<&Vault>, req: &CheckRequest, ctx: &Ctx<'_>) -> Result<CheckReport> {
    if req.drives.is_empty() {
        return Err(Error::invalid("give at least one drive"));
    }
    let mut devices: Vec<Device> = Vec::new();
    for spec in &super::expand_exports(&req.drives)?.0 {
        let d = resolve_drive(spec)?;
        if devices.iter().any(|x| x.root() == d.root()) {
            return Err(Error::invalid(format!("{spec:?} is listed twice")));
        }
        devices.push(d);
    }
    crate::check::check(&devices, vault, &req.options, ctx)
}

/// Every model locallibrary knows, with what it reads (see [`crate::equipment`]).
pub fn player_models() -> &'static [Model] {
    equipment::MODELS
}

/// The player models `check` uses when none are given.
#[derive(Debug, Clone, Default, Serialize, JsonSchema)]
pub struct RememberedPlayers {
    /// For drives of an export without models of its own.
    pub default: Vec<String>,
    pub exports: Vec<ExportPlayers>,
}

#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct ExportPlayers {
    pub id: Uuid,
    /// `None` when the export is no longer in the vault.
    pub name: Option<String>,
    pub models: Vec<String>,
}

fn remembered(vault: &Vault) -> Result<RememberedPlayers> {
    let r = vault.player_models()?;
    let mut exports = Vec::new();
    for (id, models) in r.exports {
        let name = vault.export_by_id(id)?.map(|l| l.name);
        exports.push(ExportPlayers { id, name, models });
    }
    Ok(RememberedPlayers { default: r.default, exports })
}

pub fn players_show(vault: &Vault) -> Result<RememberedPlayers> {
    remembered(vault)
}

#[derive(Debug, Clone, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SetPlayers {
    /// Model names (`CDJ-3000X`, `cdj-2000nxs2`...); stored as the table spells them.
    pub models: Vec<String>,
    /// The export (name or id) they're for; without one, every export without models of its own.
    #[serde(default)]
    pub export: Option<String>,
}

fn unknown_export(export: &str) -> Error {
    Error::NotFound(format!("export {export:?}"))
        .because(Reason::UnknownExport)
        .with("export", export)
        .action(Action::call("export.list", serde_json::json!({}), "List the exports"))
}

/// What remembering (or forgetting) player models would change.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct PlayersPlan {
    /// The export they're for; `None` for the default (every export without models of its
    /// own).
    pub export: Option<Uuid>,
    pub export_name: Option<String>,
    /// The models remembered now.
    pub from: Vec<String>,
    /// The models remembered after (empty: forgotten).
    pub to: Vec<String>,
}

/// Which models to remember for which export (`None`: the default); no models forgets them.
#[derive(Debug, Clone)]
pub struct PlayersChange {
    export: Option<Uuid>,
    models: Vec<String>,
}

/// The plan, against the models `vault` remembers (with no vault, none: it's made on apply).
fn players_plan(
    vault: Option<&Vault>,
    operation: &'static str,
    export: Option<&str>,
    models: Vec<String>,
) -> Result<Planned<PlayersPlan, PlayersChange>> {
    let (export, export_name, from) = match (export, vault) {
        (Some(export), None) => return Err(unknown_export(export)),
        (Some(export), Some(vault)) => {
            let r = vault.player_models()?;
            let l = vault.find_export(export)?.ok_or_else(|| unknown_export(export))?;
            (Some(l.id), Some(l.name), r.exports.get(&l.id).cloned().unwrap_or_default())
        }
        (None, vault) => (None, None, vault.map(Vault::player_models).transpose()?.unwrap_or_default().default),
    };
    let whose = match &export_name {
        Some(name) => format!("drives of {name}"),
        None => "every export without models of its own".to_string(),
    };
    let line = match (models.is_empty(), from.is_empty()) {
        (false, true) => format!("remember {} for {whose}", models.join(", ")),
        (false, false) => format!("remember {} for {whose} (instead of {})", models.join(", "), from.join(", ")),
        (true, _) => format!("forget the models remembered for {whose}: {}", from.join(", ")),
    };
    let noop = from == models;
    let change = PlayersChange { export, models: models.clone() };
    let plan = PlayersPlan { export, export_name, from, to: models };
    let planned = Planned::new(operation, plan, change).line(line).noop(noop);
    Ok(match vault {
        Some(vault) => {
            planned.touches(Touched::path(vault.root(), true, vec![Probe::Content(vec!["players.json".into()])]))
        }
        None => planned,
    })
}

/// What remembering these models would change (`players set`).
pub fn players_set_plan(vault: Option<&Vault>, req: &SetPlayers) -> Result<Planned<PlayersPlan, PlayersChange>> {
    let models = equipment::canonical(&req.models)?;
    if models.is_empty() {
        return Err(Error::invalid("give at least one model (`players clear` forgets them)"));
    }
    players_plan(vault, "players.set", req.export.as_deref(), models)
}

impl Operation for PlayersPlan {
    type Request = PlayersChange;
    type Report = RememberedPlayers;

    fn apply(planned: &Planned<Self, PlayersChange>, vault: Option<&Vault>, _: &Ctx<'_>) -> Result<RememberedPlayers> {
        let vault = vault.ok_or_else(|| Error::invalid("remembering player models needs the vault"))?;
        let change = planned.request();
        let _lock = vault.lock()?;
        let mut r = vault.player_models()?;
        match (change.export, change.models.is_empty()) {
            (Some(id), false) => {
                r.exports.insert(id, change.models.clone());
            }
            (Some(id), true) => {
                r.exports.shift_remove(&id);
            }
            (None, _) => r.default = change.models.clone(),
        }
        vault.save_player_models(&r)?;
        remembered(vault)
    }
}

/// Remember the models (planned and applied in one go; see [`players_set_plan`]).
pub fn players_set(vault: &Vault, req: &SetPlayers) -> Result<RememberedPlayers> {
    players_set_plan(Some(vault), req)?.apply(Some(vault), &Ctx::silent())
}

#[derive(Debug, Clone, Default, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ClearPlayers {
    /// The export (name or id) whose models to forget; without one, the default.
    #[serde(default)]
    pub export: Option<String>,
}

/// What forgetting the remembered models would change (`players clear`).
pub fn players_clear_plan(vault: Option<&Vault>, req: &ClearPlayers) -> Result<Planned<PlayersPlan, PlayersChange>> {
    players_plan(vault, "players.clear", req.export.as_deref(), Vec::new())
}

/// Forget the models (planned and applied in one go; see [`players_clear_plan`]).
pub fn players_clear(vault: &Vault, req: &ClearPlayers) -> Result<RememberedPlayers> {
    players_clear_plan(Some(vault), req)?.apply(Some(vault), &Ctx::silent())
}
