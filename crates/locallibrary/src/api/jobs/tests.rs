use super::*;

/// Steps are named as requests and progress events name them, in any case; an unknown one is
/// refused with the names it could have been.
#[test]
fn steps_are_parsed_by_their_ids() {
    assert_eq!(StepKind::parse(" Sync ").unwrap(), StepKind::Sync);
    assert!(StepKind::ALL.iter().all(|k| StepKind::parse(k.id()).ok() == Some(*k)));
    let err = StepKind::parse("dance").unwrap_err().to_string();
    assert!(
        err.contains(
            "unknown step \"dance\" (clean, replay, smart, player, settings, operations, pull, sync, pack, check, eject)"
        ),
        "{err}"
    );
}

/// Regression: when ejecting the drives failed part way, the report dropped the ones already
/// ejected, and a drive that failed kept the ones after it in.
#[test]
fn a_failed_eject_still_ejects_and_reports_the_others() {
    let roots = [PathBuf::from("/drives/B"), PathBuf::from("/drives/A")];
    let mut done = StepReport { step: StepKind::Eject, done: vec![], warnings: vec![], reports: vec![] };
    let result = eject_each(&roots, &mut done, |root| match root.ends_with("A") {
        true => Ok(EjectReport { name: "A".into(), root: root.into(), commands: vec![], powered_off: true }),
        false => Err(Error::invalid("B is busy")),
    });
    assert!(result.is_err());
    assert_eq!(done.done, ["A ejected; it can be pulled out"]);
    assert_eq!(done.reports.len(), 1);
}

/// How a pretend operation's plan goes when it's applied.
#[derive(Debug, Clone, Copy, PartialEq)]
enum Goes {
    /// Applied, saying what it did.
    Done,
    /// Refused as stale: planned again, which goes through.
    Stale,
    /// Planned only as its step runs, when it turns out to have nothing to do.
    Later,
    /// Fails.
    Fails,
    /// Applied to several drives, one of which failed.
    Partly,
    Cancelled,
}

/// A pretend operation, for running jobs without drives.
#[derive(Clone)]
struct Fake {
    summary: Vec<String>,
    warnings: Vec<String>,
    noop: bool,
    goes: Goes,
}

impl AnyPlanned for Fake {
    fn id(&self) -> &str {
        "fake"
    }
    fn operation(&self) -> &'static str {
        "fake"
    }
    fn summary(&self) -> &[String] {
        &self.summary
    }
    fn warnings(&self) -> &[String] {
        &self.warnings
    }
    fn destructive(&self) -> bool {
        false
    }
    fn is_noop(&self) -> bool {
        self.noop
    }
    fn drives(&self) -> &[Touched] {
        &[]
    }
    fn planned_at(&self) -> chrono::DateTime<chrono::Utc> {
        loclib_model::timestamp::now()
    }
    fn to_json(&self) -> Value {
        serde_json::json!({ "summary": self.summary })
    }
    fn check(&self, _: Option<&Vault>) -> Result<()> {
        Ok(())
    }
    fn apply_json(&self, _: Option<&Vault>, _: &Ctx<'_>) -> Result<Value> {
        match self.goes {
            Goes::Done | Goes::Later => Ok(serde_json::json!({ "done": self.summary })),
            Goes::Stale => Err(Error::StalePlan("the drive changed".into())),
            Goes::Fails => Err(Error::invalid("it broke")),
            Goes::Partly => Ok(serde_json::json!([{ "error": null }, { "error": { "message": "B is busy" } }])),
            Goes::Cancelled => Err(Error::Cancelled),
        }
    }
    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
}

/// A job of pretend operations runs its steps in order, each operation on the plan that was
/// shown or, refused as stale or planned as the step runs, on one planned again (whose new
/// warnings the step reports once, and which may have nothing left to do): a step's report says
/// what its operations did; the first step to fail stops the job, kept in the report when it did
/// something first, and named with its error; cancelling stops it at once. The plan sums up the
/// steps that run (by title when they say nothing more) with every step's warnings.
#[hegel::test(test_cases = 200)]
fn prop_a_job_runs_its_steps_until_one_fails(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let goes =
        || gs::sampled_from(vec![Goes::Done, Goes::Stale, Goes::Later, Goes::Fails, Goes::Partly, Goes::Cancelled]);
    let kinds = tc.draw(gs::vecs(gs::sampled_from(StepKind::ALL.to_vec())).max_size(4).unique(true));
    let mut steps = Vec::new();
    let mut model: Vec<(StepKind, Vec<Goes>, Vec<String>)> = Vec::new();
    for (s, kind) in kinds.iter().enumerate() {
        let mut step = JobStep::new(*kind);
        let ops = tc.draw(gs::vecs(goes()).max_size(3));
        let mut shown = Vec::new();
        for (o, g) in ops.iter().enumerate() {
            let line = format!("op {s}.{o}");
            let warned = tc.draw(gs::booleans()).then(|| format!("careful with {s}.{o}"));
            if *g != Goes::Later {
                shown.extend(warned.clone());
            }
            let again = Fake {
                summary: vec![format!("{line} again")],
                warnings: vec![format!("{line} was planned again")],
                noop: *g == Goes::Later,
                goes: Goes::Done,
            };
            let again: Replan = Box::new(move |_, _| Ok(Box::new(again.clone()) as Box<dyn AnyPlanned>));
            match g {
                Goes::Later => {
                    step.runs = true;
                    step.work.push(Work::Op { plan: None, again });
                }
                _ => {
                    let plan =
                        Fake { summary: vec![line], warnings: warned.into_iter().collect(), noop: false, goes: *g };
                    step.op(Box::new(plan), again);
                }
            }
        }
        assert_eq!(step.warnings, shown, "the step warns what its plans do");
        assert_eq!(step.runs, !ops.is_empty());
        let step = step.unless_runs("nothing to do");
        model.push((*kind, ops, shown));
        steps.push(step);
    }
    let plan = JobPlan::new(Vec::new(), steps, std::iter::empty::<&Device>());
    let running: Vec<StepKind> = plan.running().map(|s| s.step).collect();
    let ran = run_job(&plan, None, &Ctx::silent());
    // What the model says.
    let mut want = Vec::new();
    let mut stopped = None;
    let mut cancelled = false;
    'steps: for (s, (kind, ops, _)) in model.iter().enumerate() {
        if ops.is_empty() {
            continue;
        }
        let (mut done, mut warnings, mut reports) = (Vec::<String>::new(), Vec::<String>::new(), 0);
        for (o, g) in ops.iter().enumerate() {
            let line = format!("op {s}.{o}");
            match g {
                Goes::Done => {
                    done.push(line);
                    reports += 1;
                }
                Goes::Stale => {
                    warnings.push(format!("{line} was planned again"));
                    done.push(format!("{line} again"));
                    reports += 1;
                }
                Goes::Later => warnings.push(format!("{line} was planned again")),
                Goes::Cancelled => {
                    cancelled = true;
                    break 'steps;
                }
                Goes::Fails | Goes::Partly => {
                    reports += usize::from(*g == Goes::Partly);
                    let message = match g {
                        Goes::Fails => Error::invalid("it broke"),
                        _ => Error::Conflict("B is busy".into()),
                    };
                    if !done.is_empty() || reports > 0 {
                        want.push((*kind, done, warnings, reports));
                    }
                    stopped = Some((kind.id().to_string(), message.to_string(), message.code()));
                    break 'steps;
                }
            }
        }
        want.push((*kind, done, warnings, reports));
    }
    match ran {
        Err(e) => assert!(cancelled && matches!(e, Error::Cancelled), "{e}"),
        Ok(report) => {
            assert!(!cancelled, "a cancelled job went on");
            let got: Vec<(StepKind, Vec<String>, Vec<String>, usize)> =
                report.steps.iter().map(|s| (s.step, s.done.clone(), s.warnings.clone(), s.reports.len())).collect();
            assert_eq!(got, want);
            let stop = report.stopped.as_ref().map(|s| (s.step.clone(), s.message.clone(), s.kind));
            assert_eq!(stop, stopped);
            assert_eq!(report.did_anything(), want.iter().any(|w| !w.1.is_empty() || w.3 > 0));
        }
    }
    // The plan's own summary and warnings.
    let planned = plan.planned("job");
    let mut lines = Vec::new();
    for (kind, ops, _) in &model {
        if ops.is_empty() {
            continue;
        }
        let shown: Vec<usize> = (0..ops.len()).filter(|o| ops[*o] != Goes::Later).collect();
        let s = model.iter().position(|m| m.0 == *kind).unwrap();
        match shown.is_empty() {
            true => lines.push(kind.title().to_string()),
            false => lines.extend(shown.iter().map(|o| format!("{}: op {s}.{o}", kind.title()))),
        }
    }
    assert_eq!(planned.summary, lines);
    assert_eq!(planned.warnings, model.iter().flat_map(|m| m.2.clone()).collect::<Vec<_>>());
    assert_eq!(planned.noop, running.is_empty());
}

/// A pretend operation on files in a folder: its plan touches `touches` (by content), and
/// applying it writes `writes`. `outside` is written just before it's applied, as a rekordbox
/// export landing mid-job would be.
struct OnDisk {
    summary: Vec<String>,
    drives: Vec<Touched>,
    writes: Option<PathBuf>,
    outside: Option<PathBuf>,
}

impl OnDisk {
    fn plan(dir: &Path, line: &str, touches: &[&str], writes: Option<&str>, outside: Option<&str>) -> OnDisk {
        let keys = touches.iter().map(|k| k.to_string()).collect();
        OnDisk {
            summary: vec![line.to_string()],
            drives: vec![Touched::path(dir, true, vec![op::Probe::Content(keys)])],
            writes: writes.map(|f| dir.join(f)),
            outside: outside.map(|f| dir.join(f)),
        }
    }
}

impl AnyPlanned for OnDisk {
    fn id(&self) -> &str {
        "on-disk"
    }
    fn operation(&self) -> &'static str {
        "on-disk"
    }
    fn summary(&self) -> &[String] {
        &self.summary
    }
    fn warnings(&self) -> &[String] {
        &[]
    }
    fn destructive(&self) -> bool {
        false
    }
    fn is_noop(&self) -> bool {
        false
    }
    fn drives(&self) -> &[Touched] {
        &self.drives
    }
    fn planned_at(&self) -> chrono::DateTime<chrono::Utc> {
        loclib_model::timestamp::now()
    }
    fn to_json(&self) -> Value {
        serde_json::json!({ "summary": self.summary })
    }
    fn check(&self, _: Option<&Vault>) -> Result<()> {
        Ok(())
    }
    fn apply_json(&self, _: Option<&Vault>, _: &Ctx<'_>) -> Result<Value> {
        if let Some(f) = &self.outside {
            std::fs::write(f, "exported by rekordbox").unwrap();
        }
        if let Some(t) = self.drives.iter().find(|t| t.changed()) {
            return Err(Error::stale(&t.name, "changed"));
        }
        if let Some(f) = &self.writes {
            std::fs::write(f, "written by the job").unwrap();
        }
        Ok(serde_json::json!({ "done": self.summary }))
    }
    fn as_any(&self) -> &dyn std::any::Any {
        self
    }
}

/// Regression: a job planned again any step refused as stale, so a rekordbox export that landed
/// mid-job was planned over and applied without being confirmed. A step is planned again only
/// when the job's own earlier steps changed what it touches; any other change stops the job
/// with the stale plan, whether it lands before the job starts, between steps, or along with
/// the job's own write.
#[test]
fn a_job_plans_again_only_over_its_own_writes() {
    /// What the later step's plan touches, written from outside before the job, written from
    /// outside as the later step applies, and whether the job goes through.
    type Case = (&'static [&'static str], Option<&'static str>, Option<&'static str>, bool);
    let cases: [Case; 4] = [
        (&["a"], None, None, true),
        (&["a"], None, Some("a"), false),
        (&["a", "b"], Some("b"), None, false),
        (&["b"], None, Some("b"), false),
    ];
    for (touches, before, during, goes) in cases {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("a"), "as exported").unwrap();
        let mut first = JobStep::new(StepKind::Clean);
        let plan = OnDisk::plan(dir.path(), "wrote a", &["a"], Some("a"), None);
        first.op(Box::new(plan), Box::new(|_, _| unreachable!("the first step isn't stale")));
        let mut later = JobStep::new(StepKind::Replay);
        let plan = OnDisk::plan(dir.path(), "replayed", touches, None, during);
        let again_dir = dir.path().to_path_buf();
        let again: Replan = Box::new(move |_, _| {
            Ok(Box::new(OnDisk::plan(&again_dir, "replayed again", &[], None, None)) as Box<dyn AnyPlanned>)
        });
        later.op(Box::new(plan), again);
        let plan = JobPlan::new(Vec::new(), vec![first, later], std::iter::empty::<&Device>());
        if let Some(f) = before {
            std::fs::write(dir.path().join(f), "exported before the job").unwrap();
        }
        let report = run_job(&plan, None, &Ctx::silent()).unwrap();
        let case = format!("touches {touches:?}, before {before:?}, during {during:?}");
        assert_eq!(report.steps[0].done, ["wrote a"], "{case}");
        match goes {
            true => {
                assert!(report.stopped.is_none(), "{case}: {:?}", report.stopped);
                assert_eq!(report.steps[1].done, ["replayed again"], "{case}");
            }
            false => {
                let stopped = report.stopped.as_ref().unwrap_or_else(|| panic!("{case}: went on"));
                assert_eq!((stopped.step.as_str(), stopped.kind), ("replay", "stale_plan"), "{case}");
                assert_eq!(report.steps.len(), 1, "{case}");
            }
        }
    }
}

/// Ejecting drives one at a time tries every one: it says, for each ejected, whether it can be
/// pulled out or only unmounted, with its report; the first failure is the result, and each after
/// it a warning.
#[hegel::test(test_cases = 100)]
fn prop_every_drive_is_tried_and_the_first_failure_is_the_result(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let outcomes: Vec<Option<bool>> = tc.draw(gs::vecs(gs::optional(gs::booleans())).max_size(4));
    let roots: Vec<PathBuf> = (0..outcomes.len()).map(|i| PathBuf::from(format!("/drives/D{i}"))).collect();
    let mut done = StepReport { step: StepKind::Eject, done: vec![], warnings: vec![], reports: vec![] };
    let result = eject_each(&roots, &mut done, |root| {
        let i: usize = root.to_string_lossy()[9..].parse().unwrap();
        match outcomes[i] {
            Some(powered_off) => {
                Ok(EjectReport { name: format!("D{i}"), root: root.into(), commands: vec![], powered_off })
            }
            None => Err(Error::invalid(format!("D{i} is busy"))),
        }
    });
    let ejected: Vec<String> = outcomes
        .iter()
        .enumerate()
        .filter_map(|(i, o)| {
            o.map(|off| match off {
                true => format!("D{i} ejected; it can be pulled out"),
                false => format!("D{i} ejected (unmounted; power stays on)"),
            })
        })
        .collect();
    assert_eq!(done.done, ejected);
    assert_eq!(done.reports.len(), ejected.len());
    let later: Vec<String> = (outcomes.iter().enumerate().filter(|(_, o)| o.is_none()).skip(1))
        .map(|(i, _)| format!("/drives/D{i} wasn't ejected: {}", Error::invalid(format!("D{i} is busy"))))
        .collect();
    assert_eq!(done.warnings, later);
    match outcomes.iter().position(Option::is_none) {
        Some(i) => assert_eq!(result.unwrap_err().to_string(), Error::invalid(format!("D{i} is busy")).to_string()),
        None => result.unwrap(),
    }
}
