//! `plugins.source.*`: a drive built from a plugin's library source, planned (what it reads from
//! the folders chosen, and what's copied and removed) and written.

use locallibrary::collection_export::{CollectionExportOptions, CollectionExportPlan};
use locallibrary::op::Planned;
use locallibrary::plugin::SourceExport;

use crate::plugins::host;
use crate::rpc::RpcError;
use crate::rpc::methods::{Call, PlanVault, Registry};

pub(super) fn register(r: &mut Registry) {
    r.plan("plugins.source.plan", plan).long().destructive();
    r.apply("plugins.source.apply", PlanVault::Optional, |c, req: SourceExport| {
        Ok(plan(c, req)?.apply(c.vault_opt().as_ref(), c.ctx)?)
    })
    .long()
    .destructive();
}

/// With `analyze`, the analyzers run as it's planned, keeping what they work out in the vault (made
/// if there's none yet), so the plan answered is the one `plugins.source.apply` writes.
fn plan(c: &Call<'_>, req: SourceExport) -> Result<Planned<CollectionExportPlan, CollectionExportOptions>, RpcError> {
    let host = host()?;
    Ok(match req.analyze {
        true => host.plan_source_export_analysed(&req, &c.vault()?, c.ctx)?,
        false => host.plan_source_export(&req, c.existing()?.as_ref(), c.ctx)?,
    })
}
