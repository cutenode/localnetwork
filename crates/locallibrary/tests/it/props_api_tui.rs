//! Properties of the plans the terminal player added to the service layer (`api::tui`): saving a
//! drive in the vault, planned before it's made.

use crate::common::{self, path};

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::api::{self, PullRequest};
use locallibrary::compare::Relation;
use locallibrary::progress::Ctx;
use locallibrary::vault::Vault;

/// A drive's pull, planned against no vault or one that saved it once or twice (the drive changed
/// since or not), into the library its last pull linked it to, the one named, or one the vault
/// lacks: a library the vault lacks is refused unless it's to be started; otherwise the plan starts
/// a library exactly when there's none to pull into, and has nothing to do exactly when the drive
/// is as the vault last saved it. Applied, with the vault, another or none, the library has the
/// drive as it is, so planning again has nothing to do.
#[hegel::test(test_cases = 8)]
fn prop_a_pull_plan_says_what_pulling_would_do(tc: TestCase) {
    let dir = tempfile::tempdir().unwrap();
    let root = common::demo_drive(dir.path(), "USB");
    let vault_root = dir.path().join("vault");
    let ctx = Ctx::silent();
    let pulls = tc.draw(gs::integers::<usize>().max_value(2));
    for i in 0..pulls {
        if i > 0 {
            common::export_new_track(&root, "New", &format!("Track {i}"));
        }
        let vault = Vault::open_or_init(&vault_root).unwrap();
        api::pull(&vault, &PullRequest { drive: path(&root), ..Default::default() }, &ctx).unwrap();
    }
    let changed = pulls > 0 && tc.draw(gs::booleans());
    if changed {
        common::export_new_track(&root, "New", "Since");
    }
    let named = tc.draw(gs::sampled_from(vec![None, Some("USB"), Some("Elsewhere")]));
    let new_export = tc.draw(gs::booleans());
    let req = PullRequest { drive: path(&root), export: named.map(Into::into), new_export, ..Default::default() };

    let planned = api::pull_plan(&vault_root, &req, &ctx);
    let existing = pulls > 0 && named != Some("Elsewhere");
    if named.is_some() && !existing && !new_export {
        assert_eq!(planned.unwrap_err().code(), "not_found");
        return;
    }
    let plan = planned.unwrap();
    assert_eq!(plan.new_export, !existing);
    assert_eq!(plan.export, named.unwrap_or("USB"));
    let relation = existing.then_some(if changed { Relation::RightNewer } else { Relation::Identical });
    assert_eq!(plan.relation, relation);
    assert_eq!(plan.noop, relation == Some(Relation::Identical));
    assert_eq!(plan.head.is_some(), existing);

    let other = Vault::open_or_init(dir.path().join("other")).unwrap();
    let mine = Vault::open(&vault_root).ok();
    let with = match tc.draw(gs::integers::<u8>().max_value(2)) {
        0 => None,
        1 => mine.as_ref(),
        _ => Some(&other),
    };
    plan.apply(with, &ctx).unwrap();
    let vault = Vault::open(&vault_root).unwrap();
    assert!(vault.find_export(&plan.export).unwrap().is_some_and(|l| l.head.is_some()));
    assert!(other.exports().unwrap().is_empty(), "pulled into the vault the plan was for");
    let again = api::pull_plan(&vault_root, &req, &ctx).unwrap();
    assert!(again.noop && !again.new_export, "{:?}", again.summary);
}
