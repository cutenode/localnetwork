//! What the service layer does without the vault, or with a vault that isn't the drive's: plans
//! that keep something in the vault are refused when applied without it, and lookups of a drive's
//! export in a vault that doesn't hold it say so, each before anything is written.

use crate::common::{self, path};
use crate::props_api_drives::saved_copy;

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::api;
use locallibrary::device::{Device, dunce_canonicalize};
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;
use locallibrary::{Error, Result};

/// A plan applied without the vault.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Plan {
    Provision,
    Push,
    AdoptAs,
    ImportSettings,
    Players,
    SetJob,
}

/// The saved demo's Main (with a track exported since it was saved), New (a blank drive), and
/// the vault holding Main's library.
fn apply_without_vault(vault: &Vault, main: &str, new: &str, plan: Plan) -> Result<String> {
    let ctx = Ctx::silent();
    let refused = |r: Result<()>| r.map(|()| "applied".to_string());
    match plan {
        Plan::Provision => {
            let req: api::ProvisionRequest = serde_json::from_value(serde_json::json!({ "target": new })).unwrap();
            refused(api::provision_plan(vault, &req, &ctx)?.apply(None, &ctx).map(|_| ()))
        }
        Plan::Push => {
            let req: api::PushRequest = serde_json::from_value(serde_json::json!({ "drive": new })).unwrap();
            refused(api::push_plan(vault, &req, &ctx)?.apply(None, &ctx).map(|_| ()))
        }
        Plan::AdoptAs => {
            let req = api::AdoptAs { drive: new.into(), known: "Main".into() };
            refused(api::drive_adopt_as_plan(vault, &req)?.apply(None, &ctx).map(|_| ()))
        }
        Plan::ImportSettings => {
            let req = api::ImportSettings { drive: Some(main.into()) };
            refused(api::settings_import_plan(vault, &req)?.apply(None, &ctx).map(|_| ()))
        }
        Plan::Players => {
            let req = api::SetPlayers { models: vec!["cdj-3000".into()], export: Some("Main".into()) };
            refused(api::players_set_plan(Some(vault), &req)?.apply(None, &ctx).map(|_| ()))
        }
        Plan::SetJob => {
            let req = api::SetJobRequest { drives: vec![main.into()], eject: false, ..Default::default() };
            let report = api::set_job_plan(vault, &req, &ctx)?.apply(None, &ctx)?;
            // A job reports the step it stopped at instead of failing.
            assert!(report.steps.is_empty(), "nothing done before the pull: {:?}", report.steps);
            let stopped = report.stopped.expect("stopped at the pull");
            assert_eq!(stopped.step, "pull");
            Err(Error::Invalid(stopped.message))
        }
    }
}

/// Plans that keep something in the vault (setting up a drive, pushing a snapshot, giving a drive
/// a known identity, importing My Settings, remembering player models, and a set job's saving of a
/// drive the vault hasn't got yet), each planned with the vault and applied without it in any
/// order, are refused saying what needs the vault, and leave the vault and both drives as they
/// were. Without a vault, an export's drive group can't be found either.
#[hegel::test(test_cases = 4)]
#[hegel::explicit_test_case(plans = vec![Plan::Provision, Plan::Push, Plan::AdoptAs, Plan::ImportSettings, Plan::Players, Plan::SetJob])]
fn prop_plans_that_keep_something_in_the_vault_are_refused_without_it(tc: TestCase) {
    let all = vec![Plan::Provision, Plan::Push, Plan::AdoptAs, Plan::ImportSettings, Plan::Players, Plan::SetJob];
    let plans = tc.draw(gs::vecs(gs::sampled_from(all)).min_size(1).max_size(4));
    let dir = tempfile::tempdir().unwrap();
    let (vault, main) = saved_copy(dir.path());
    common::export_new_track(&main, "Artist", "Since the save");
    let new = dunce_canonicalize(&common::blank(main.parent().unwrap(), "New"));
    let before = (common::drive_files(vault.root()), common::drive_files(&main), common::drive_files(&new));

    for plan in plans {
        let why = match plan {
            Plan::Provision => "setting up a drive needs the vault",
            Plan::Push => "writing a snapshot needs the vault",
            Plan::AdoptAs => "a known drive's identity is in the vault",
            Plan::ImportSettings => "importing settings needs the vault",
            Plan::Players => "remembering player models needs the vault",
            Plan::SetJob => "saving a drive needs the vault",
        };
        let result = apply_without_vault(&vault, &path(&main), &path(&new), plan);
        assert!(matches!(&result, Err(Error::Invalid(m)) if m == why), "{plan:?}: {result:?}");
        let after = (common::drive_files(vault.root()), common::drive_files(&main), common::drive_files(&new));
        assert!(after == before, "{plan:?} changed nothing");
    }
    assert!(Device::open(&new).is_ok_and(|d| d.id().is_none()), "New isn't given an identity");
    let group = api::drive_group(None, Some("Main"));
    assert!(matches!(&group, Err(Error::NotFound(m)) if m.contains("there's no vault yet")), "{group:?}");
}

/// Main, linked to its export in the vault it was saved in, read against another vault that
/// holds no such library (or one, Empty, with no snapshots): restoring a playlist from the
/// export's snapshots and counting plays since a date (any of a year, a month or a day) are
/// refused naming the library that isn't there, and a difference from Empty is refused for its
/// having no snapshots; nothing on Main changes. Renaming Main there names the exports it has.
#[hegel::test(test_cases = 6)]
fn prop_a_drive_whose_library_another_vault_lacks_is_refused_naming_it(tc: TestCase) {
    let since = tc.draw(gs::sampled_from(vec!["2025", "2025-09", "2025-09-30"]));
    let playlist = tc.draw(gs::sampled_from(vec!["Techno", "Folder/Name", "nothing like it"]));
    let empty_left = tc.draw(gs::booleans());
    let dir = tempfile::tempdir().unwrap();
    let (vault, main) = saved_copy(dir.path());
    let library = vault.find_export("Main").unwrap().expect("saved").id;
    let other = Vault::open_or_init(dir.path().join("other")).unwrap();
    // Renaming an export names the ones there are when the one named isn't.
    let rename = |library: &str| {
        let req = api::RenameExport { export: library.into(), name: "Renamed".into() };
        api::export_rename(&other, &req).map(|l| l.name)
    };
    let none = rename("Main");
    assert!(matches!(&none, Err(Error::NotFound(m)) if m.ends_with("(it has no exports yet)")), "{none:?}");
    other.create_export("Empty").unwrap();
    let one = rename("Main");
    assert!(matches!(&one, Err(Error::NotFound(m)) if m.ends_with("(it has \"Empty\")")), "{one:?}");
    let before = common::drive_files(&main);
    let ctx = Ctx::silent();

    let req = api::PlaylistRestoreRequest { drive: path(&main), playlist: playlist.into(), from: None };
    let restore = api::playlist_restore_plan(Some(&other), &req, &ctx).map(|p| p.noop);
    let missing = format!("export {library} in the vault");
    assert!(matches!(&restore, Err(Error::NotFound(m)) if *m == missing), "{restore:?}");

    let req = api::PlayStatsRequest { source: path(&main), since: Some(since.into()), limit: None };
    let stats = api::play_stats(Some(&other), &req).map(|s| s.since.is_some());
    assert!(matches!(&stats, Err(Error::NotFound(m)) if m == "the source's export"), "{stats:?}");
    // In its own vault, the library is there: it's the date that has no snapshot before it.
    let own = api::play_stats(Some(&vault), &req).map(|s| s.since.is_some());
    assert!(matches!(&own, Err(Error::NotFound(m)) if m.starts_with("a snapshot of Main from before")), "{own:?}");

    let (left, right) = match empty_left {
        true => ("Empty".to_string(), path(&main)),
        false => (path(&main), "Empty".to_string()),
    };
    let diff = api::diff(Some(&other), &api::DiffRequest { left, right, playlist: None }).map(|_| ());
    assert!(matches!(&diff, Err(Error::NotFound(m)) if m == "export \"Empty\" has no snapshots"), "{diff:?}");
    assert_eq!(common::drive_files(&main), before);
}
