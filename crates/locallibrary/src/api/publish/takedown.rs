//! Taking down a published record: the account's profile or My Settings (`profile unpublish`,
//! `settings unpublish`), and the playlists and Picks of [`super::lists`]. Each plan shows what
//! Local Network's directory has there and whether the session may delete it. Taking down works
//! while publishing isn't available, so a DJ can always take down what's public.

use std::path::Path;

use super::PlannedUnpublish;
use crate::Result;
use crate::atmosphere::lexicon;
use crate::op::Planned;
use crate::publish::{self, UnpublishPlan, Unpublished};

/// A record the account publishes once, under the key `self`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OwnRecord {
    Profile,
    Settings,
}

impl OwnRecord {
    fn collection(self) -> &'static str {
        match self {
            OwnRecord::Profile => lexicon::PROFILE,
            OwnRecord::Settings => lexicon::SETTINGS,
        }
    }

    /// The record in words, as plans and commands name it.
    pub fn what(self) -> &'static str {
        match self {
            OwnRecord::Profile => "your profile",
            OwnRecord::Settings => "your My Settings",
        }
    }

    fn operation(self) -> &'static str {
        match self {
            OwnRecord::Profile => "profile.unpublish",
            OwnRecord::Settings => "settings.unpublish",
        }
    }
}

/// Taking down the account's `record`: what's published there now, and whether the session may
/// delete it. Planned signed out, it can only say nothing can be taken down.
pub fn own_unpublish_plan(store_root: &Path, record: OwnRecord) -> Result<PlannedUnpublish> {
    let plan = publish::unpublish_plan(store_root, record.collection(), "self")?;
    Ok(planned_unpublish(record.operation(), record.what(), store_root, plan))
}

/// Take down the account's `record` (planned and taken down in one go).
pub fn own_unpublish_apply(store_root: &Path, record: OwnRecord) -> Result<Unpublished> {
    let plan = own_unpublish_plan(store_root, record)?;
    publish::unpublish(plan.request(), &plan)
}

/// Wrap a takedown's plan: `what` names the record in the summary ("your Picks").
pub(super) fn planned_unpublish(
    operation: &'static str,
    what: &str,
    store_root: &Path,
    plan: UnpublishPlan,
) -> PlannedUnpublish {
    let mut warnings = Vec::new();
    let line = match (&plan.account, &plan.uri, &plan.current) {
        (Some(info), Some(uri), Some(_)) => format!("take down {what}, published as {} ({uri})", info.name()),
        (Some(info), Some(uri), None) => {
            let directory = match &plan.unasked {
                None => "doesn't have".to_string(),
                Some(why) => format!("couldn't be asked about ({why})"),
            };
            format!("take down {what} as {} ({uri}), which Local Network's directory {directory}", info.name())
        }
        _ => {
            warnings.push("not signed in to an Atmosphere account: sign in to take it down".to_string());
            format!("{what} can't be looked up signed out")
        }
    };
    if plan.missing_scope.is_some() {
        warnings.push(
            "this session can't take it down yet: sign in again allowing publishing (`account.login.begin` with \
             `publish: true`)"
                .into(),
        );
    }
    let signed_in = plan.account.is_some();
    Planned::new(operation, plan, store_root.to_path_buf())
        .summary(vec![line])
        .warnings(warnings)
        .noop(!signed_in)
        .destructive(signed_in)
}
