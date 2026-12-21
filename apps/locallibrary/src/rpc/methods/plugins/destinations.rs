//! `plugins.vault.*`: the vault copied to a plugin's vault destination, brought back from it, and
//! drives verified and repaired with its good copies; `plugins.publish.*`: a set published at a
//! plugin's set destination, planned with the plugin's dry run.

use locallibrary::api::{self, CopyOptions, RepairRequest, VerifyRequest};
use locallibrary::offsite::{self, RestoreOptions};
use locallibrary::op::Planned;
use locallibrary::plugin::SetPublish;
use locallibrary::scrub;
use schemars::JsonSchema;
use serde::Deserialize;

use crate::plugins::host;
use crate::rpc::RpcError;
use crate::rpc::methods::{Call, PlanVault, Registry};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct CopyTo {
    /// `<plugin>:<destination>`: one of a plugin's vault destinations.
    destination: String,
    /// Copy over a copy that has snapshots the vault doesn't, or that's another vault's.
    #[serde(default)]
    force: bool,
    /// Say what would be copied, and copy nothing.
    #[serde(default)]
    dry_run: bool,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct RestoreFrom {
    destination: String,
    #[serde(flatten)]
    options: RestoreOptions,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct VerifyFrom {
    /// Whose good copies the files the vault and the drives lack are offered from.
    destination: String,
    #[serde(flatten)]
    verify: VerifyRequest,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct RepairFrom {
    /// Whose good copies are fetched into the vault first.
    destination: String,
    #[serde(flatten)]
    repair: RepairRequest,
}

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct PublishSetAt {
    /// `<plugin>:<destination>`: one of a plugin's set destinations.
    destination: String,
    /// The set: its id (or the start of it), title or day, or `last`.
    set: String,
    /// Positions (from 1) of tracks to publish without naming them. Tracks the set marks unnamed
    /// and tracks the profile hides (`profile hide`) are never named either.
    #[serde(default)]
    hide: Vec<usize>,
}

pub(super) fn register(r: &mut Registry) {
    r.immediate("plugins.vault.copy", |c, req: CopyTo| {
        let vault = c.vault()?;
        let dest = host()?.vault_destination(&req.destination, Some(&vault))?;
        let options = CopyOptions { force: req.force, dry_run: req.dry_run, ..CopyOptions::default() };
        Ok(offsite::copy_to(&vault, &dest, &options, c.ctx)?)
    })
    .long()
    .destructive();
    r.immediate("plugins.vault.restore", |c, req: RestoreFrom| {
        let vault = c.vault()?;
        let dest = host()?.vault_destination(&req.destination, Some(&vault))?;
        Ok(offsite::restore(&vault, &dest, &req.options, c.ctx)?)
    })
    .long();
    r.read("plugins.vault.verify", |c, req: VerifyFrom| {
        let vault = c.vault()?;
        let dest = host()?.vault_destination(&req.destination, Some(&vault))?;
        let mut report = api::drive_verify(Some(&vault), &req.verify, c.ctx)?;
        scrub::offer(&mut report, &dest, c.ctx)?;
        Ok(report)
    })
    .long();
    r.immediate("plugins.vault.repair", |c, req: RepairFrom| {
        let vault = c.vault()?;
        let dest = host()?.vault_destination(&req.destination, Some(&vault))?;
        scrub::fetch(&vault, &dest, &req.repair.problems, c.ctx)?;
        Ok(api::drive_repair(Some(&vault), &req.repair, c.ctx)?)
    })
    .long()
    .destructive();
    // Publishing reaches outside this computer: a front end always confirms it.
    r.plan("plugins.publish.plan", publish_plan).long();
    r.apply("plugins.publish.apply", PlanVault::Required, |c, req: PublishSetAt| {
        Ok(publish_plan(c, req)?.apply(Some(&c.vault()?), c.ctx)?)
    })
    .long();
}

fn publish_plan(c: &Call<'_>, req: PublishSetAt) -> Result<Planned<SetPublish>, RpcError> {
    Ok(host()?.publish_plan(&req.destination, &req.set, &req.hide, &c.vault()?, c.ctx)?)
}
