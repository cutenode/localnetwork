//! Accesses: the scopes of an account of a type a plugin is given, at a sign-in for it or as the
//! user says, its default for the type answering `{account:<type>}`. Its token goes into a request
//! only where one of the access's scopes covers it and the account was given what that scope
//! asks, and only while the access has every scope the plugin needs; anything else fails before a
//! request is sent, and an error the plugin passes on is resolved as its manifest says.

use hegel::TestCase;
use hegel::generators as gs;
use locallibrary::error::{Action, Reason};
use locallibrary::plugin::AccountId;

use super::accounts::{form, has};
use super::net::Got;
use super::shared_accounts::{Losing, Mock, WITH, asking, keys_plugin, mock_among, mock_for, options, who};
use super::*;
use crate::mock_oauth::sent_at;

/// The mock type's scopes (see `shared_accounts::account_plugin`).
pub(super) const SCOPES: [&str; 3] = ["read", "write", "peek"];

/// What the mock type's scope `scope` asks the service for.
pub(super) fn asks(scope: &str) -> &'static [&'static str] {
    match scope {
        "read" => &["read"],
        "write" => &["write", "read"],
        _ => &[],
    }
}

/// Whether the mock type's scope `scope` covers a `method` request to `path`.
fn covers(scope: &str, method: &str, path: &str) -> bool {
    match scope {
        "read" => method == "GET" && path.starts_with("/r/"),
        "write" => method == "POST" && path.starts_with("/w/"),
        _ => method == "GET" && path.starts_with("/p/"),
    }
}

pub(super) fn account(subject: &str) -> AccountId {
    AccountId { plugin: WITH.into(), subject: subject.into() }
}

/// Some of [`SCOPES`], as the test draws them.
pub(super) fn some(tc: &TestCase) -> Vec<&'static str> {
    SCOPES.into_iter().filter(|_| tc.draw(gs::booleans())).collect()
}

impl Mock {
    /// What the echo plugin's `method` request to `path` answered, naming an account as `named`
    /// in the query parameter `query`, or in the `Authorization` header.
    pub(super) fn fetch_as(&self, method: &str, path: &str, named: &str, query: Option<&str>) -> Value {
        let url = format!("{}{path}", self.server.url);
        self.f.fetch(match query {
            Some(name) => json!({ "url": format!("{url}?{name}={named}"), "method": method }),
            None => json!({ "url": url, "method": method, "headers": { "Authorization": named } }),
        })
    }

    /// Whether the last request the service got had `token` where `query` says (the
    /// `Authorization` header after `Bearer` without one). Never prints a token.
    fn last_had(&self, token: &str, query: Option<&str>) -> bool {
        let got = self.server.got().last().cloned().unwrap_or_default();
        match query {
            Some(name) => {
                got.target.ends_with(&format!("?{name}={token}")) && !got.headers.contains_key("authorization")
            }
            None => got.headers.get("authorization").is_some_and(|a| *a == format!("Bearer {token}")),
        }
    }

    /// What the echo plugin failing as `kind`, with `reason` and `fields`, is to the host.
    fn passed_on(&self, kind: &str, reason: Option<&str>, fields: &Value) -> Error {
        let failing = json!({ "fail": kind, "message": "it can't", "reason": reason, "fields": fields });
        self.f.echo_params(failing).unwrap_err()
    }
}

/// How a request names the account.
#[derive(Debug, Clone, Copy)]
enum Naming {
    /// `{account:mock}`.
    Default,
    /// `{account:mock/<id>}`, the access's id.
    Its,
    /// `{account:mock/<id>}`, an id no access of the plugin's has.
    Another,
}

/// For an echo plugin needing any of the mock type's scopes (the rest optional), an account
/// given what any of them ask, given to it or not (with any optional scopes, and maybe missing
/// one it needs now), signed out or its session ended or neither, and a request of any method to
/// any address, naming the account by type, by the access or by another: the token goes, where
/// the type says, exactly when the plugin has the access named, the account is signed in, the
/// access has every scope the plugin needs, one of its scopes covers the request and the account
/// was given what that one asks; otherwise it fails as `access` (losing the account took the
/// access with it) or `scope`, naming the type and the account plugin, and nothing is sent. No
/// token gets out.
#[hegel::test(test_cases = 16)]
fn prop_a_token_goes_only_where_an_access_scope_covers(tc: TestCase) {
    let query = tc.draw(gs::sampled_from(vec![None, Some("access_token")]));
    let place = query.map_or(json!({}), |name| json!({ "token": { "query": name } }));
    let mut needs = some(&tc);
    if needs.is_empty() {
        needs.push(tc.draw(gs::sampled_from(SCOPES.to_vec())));
    }
    let optional: Vec<&str> = SCOPES.into_iter().filter(|s| !needs.contains(s)).collect();
    let m = mock_for(3600, "/userinfo", place, &asking(&needs, &optional));
    m.state.lock().unwrap().unscoped = true;
    let asked = some(&tc);
    m.sign_in_for(None, who(json!("a"), Some("a@mock.example")), None, &asked).0.unwrap();
    let allowed: Vec<&str> = asked.iter().flat_map(|s| asks(s)).copied().collect();

    let given = tc.draw(gs::booleans());
    let (mut scopes, mut id) = (Vec::new(), "ffffffff".to_string());
    if given {
        let extra: Vec<String> = optional.iter().filter(|_| tc.draw(gs::booleans())).map(|s| s.to_string()).collect();
        let access = m.f.plugins.give_access("echo", &account("a"), &extra, &m.f.vault).unwrap();
        assert!(access.default && access.name == "a@mock.example", "the first access is the default");
        (scopes, id) = (access.scopes, access.id);
    }
    // Given before the plugin needed one of the scopes it needs now.
    let dropped = given && tc.draw(gs::booleans());
    if dropped {
        let kept = json!(scopes.iter().filter(|s| *s != needs[0]).collect::<Vec<_>>());
        m.edit("accounts.json", |book| book["accesses"][0]["scopes"] = kept);
    }
    let lost = tc.draw(gs::sampled_from(vec![None, Some(Losing::SignOut), Some(Losing::SessionEnds)]));
    if let Some(how) = lost {
        m.lose("a", how);
    }
    let naming = tc.draw(gs::sampled_from(vec![Naming::Default, Naming::Its, Naming::Another]));
    let named = match naming {
        Naming::Default => "{account:mock}".to_string(),
        Naming::Its => format!("{{account:mock/{id}}}"),
        Naming::Another => "{account:mock/0a1b2c3d}".to_string(),
    };
    let method = tc.draw(gs::sampled_from(vec!["GET", "POST"]));
    let path = tc.draw(gs::sampled_from(vec!["/r/x", "/w/x", "/p/x", "/o/x"]));
    let sent = m.server.got().len();
    let answer = m.fetch_as(method, path, &named, query);

    let covering: Vec<&String> = scopes.iter().filter(|s| covers(s, method, path)).collect();
    let expected = match () {
        _ if !given || lost.is_some() || matches!(naming, Naming::Another) => Err(("access", None)),
        _ if dropped => Err(("scope", None)),
        _ if covering.is_empty() => Err(("scope", None)),
        _ if !covering.iter().any(|s| asks(s).iter().all(|a| allowed.contains(a))) => Err(("scope", None)),
        _ => Ok(()),
    };
    match expected {
        Ok(()) => {
            assert_eq!(answer["result"]["status"], 200, "{answer}");
            assert!(m.last_had("at-1", query), "not sent the token where the type says");
        }
        Err((kind, reason)) => {
            let e = &answer["error"]["data"];
            assert_eq!((e["kind"].as_str(), e["reason"].as_str()), (Some(kind), reason), "{answer}");
            assert_eq!((&e["fields"]["type"], &e["fields"]["account_plugins"]), (&json!("mock"), &json!([WITH])));
            assert_eq!(m.server.got().len(), sent, "something was sent");
        }
    }
    // What the service answered is the service's: it echoes the `Authorization` header it got.
    assert!(!m.leaked(&[answer["error"].clone()]), "a token is out where it may not be");
}

/// `scopes`, sorted, to compare as a set.
fn sorted<S: AsRef<str>>(scopes: &[S]) -> Vec<&str> {
    let mut all: Vec<&str> = scopes.iter().map(AsRef::as_ref).collect();
    all.sort_unstable();
    all.dedup();
    all
}

/// For an echo plugin needing any of the mock type's scopes (the rest optional) and any sign-ins
/// for it, as either of two people, maybe again as an account kept, asking for any of the scopes
/// it can do without, the service giving any of what they ask (or not saying, so giving what
/// it was asked): its access gets the scopes it needs, whatever was given, and those it can do
/// without whose asks were all given; the sign-in says which scopes the service declined, and
/// the access remembers them until a sign-in for it gives them; and a sign-in again that comes
/// back as another person keeps that account but gives echo no access to it.
#[hegel::test(test_cases = 12)]
fn prop_a_plugin_is_given_only_what_the_service_granted(tc: TestCase) {
    let mut needs = some(&tc);
    if needs.is_empty() {
        needs.push(tc.draw(gs::sampled_from(SCOPES.to_vec())));
    }
    let optional: Vec<&str> = SCOPES.into_iter().filter(|s| !needs.contains(s)).collect();
    let m = mock_for(3600, "/userinfo", json!({}), &asking(&needs, &optional));
    // Echo's access to each of `SUBJECTS[..2]`, if it has one: its scopes, and those declined.
    let mut model: [Option<(Vec<&str>, Vec<&str>)>; 2] = [None, None];
    let mut known = Vec::new();
    for step in 0..tc.draw(gs::integers::<usize>().min_value(1).max_value(3)) {
        let p = tc.draw(gs::integers::<usize>().max_value(1));
        let again = match known.is_empty() {
            true => None,
            false => tc.draw(gs::optional(gs::sampled_from(known.clone()))),
        };
        let asked: Vec<&str> = optional.iter().copied().filter(|_| tc.draw(gs::booleans())).collect();
        let gives: Option<Vec<&str>> = tc
            .draw(gs::booleans())
            .then(|| ["read", "write"].into_iter().filter(|_| tc.draw(gs::booleans())).collect());
        {
            let mut s = m.state.lock().unwrap();
            s.unscoped = gives.is_none();
            s.gives = gives.as_ref().map(|g| g.iter().map(|s| s.to_string()).collect());
        }
        let again_as = again.map(|j: usize| SUBJECTS[j]);
        let done = m.sign_in(who(json!(SUBJECTS[p]), None), again_as, &asked).0.unwrap();
        if !known.contains(&p) {
            known.push(p);
        }
        if again.is_some_and(|j| j != p) {
            assert_eq!((done.instead_of.as_deref(), &done.access, done.declined.len()), (again_as, &None, 0));
            assert!(m.listed().iter().any(|a| a.subject == SUBJECTS[p]), "step {step}: not kept");
        } else {
            let given: Vec<&str> = needs.iter().chain(&asked).copied().collect();
            let allowed = |s: &str| gives.as_ref().is_none_or(|g| asks(s).iter().all(|a| g.contains(a)));
            let declined: Vec<&str> = given.iter().copied().filter(|s| !allowed(s)).collect();
            let giving: Vec<&str> = given.iter().copied().filter(|s| needs.contains(s) || allowed(s)).collect();
            let (scopes, was) = model[p].take().unwrap_or_default();
            let still: Vec<&str> = was.into_iter().filter(|s| !giving.contains(s)).chain(declined.clone()).collect();
            let now = ([scopes, giving].concat(), still);
            assert_eq!(sorted(&done.declined), sorted(&declined), "step {step}");
            let access = done.access.unwrap();
            assert_eq!(
                (sorted(&access.scopes), sorted(&access.declined)),
                (sorted(&now.0), sorted(&now.1)),
                "step {step}"
            );
            model[p] = Some(now);
        }
        for (i, expected) in model.iter().enumerate() {
            let listed = m.f.plugins.accesses(&m.f.vault, Some("echo"), Some(&account(SUBJECTS[i]))).unwrap();
            let said = listed.first().map(|a| (sorted(&a.scopes), sorted(&a.declined)));
            let expected = expected.as_ref().map(|(scopes, declined)| (sorted(scopes), sorted(declined)));
            assert_eq!(said, expected, "step {step}");
        }
    }
}

/// A step of [`prop_the_default_access_answers_the_type_alone`], naming accounts by their place in
/// [`SUBJECTS`].
#[derive(Debug, Clone, Copy)]
enum Step {
    Give(usize),
    SetDefault(usize),
    TakeAway(usize),
}

const SUBJECTS: [&str; 3] = ["a", "b", "c"];

/// For any order of giving the echo plugin access to three accounts, making one its default and
/// taking them away: its first access is its default, setting one makes it the default (giving
/// it first when it isn't), taking the default away leaves the one left the default when one is
/// left and none otherwise, and taking away one it hasn't is refused; `{account:mock}` gets the
/// default's token, or fails as `access` when there's none.
#[hegel::test(test_cases = 8)]
fn prop_the_default_access_answers_the_type_alone(tc: TestCase) {
    let m = mock_for(3600, "/userinfo", json!({}), &asking(&["read"], &[]));
    for subject in SUBJECTS {
        // Each gets the next token: `at-1` for the first.
        m.sign_in_for(None, who(json!(subject), None), None, &["read"]).0.unwrap();
    }
    let each = (0..SUBJECTS.len()).flat_map(|i| [Step::Give(i), Step::SetDefault(i), Step::TakeAway(i)]);
    let steps = tc.draw(gs::vecs(gs::sampled_from(each.collect::<Vec<_>>())).max_size(6));
    let (mut has, mut default) = ([false; 3], None);
    for (n, step) in steps.into_iter().enumerate() {
        let plugins = &m.f.plugins;
        match step {
            Step::Give(i) => {
                plugins.give_access("echo", &account(SUBJECTS[i]), &[], &m.f.vault).unwrap();
                if !has.iter().any(|h| *h) {
                    default = Some(i);
                }
                has[i] = true;
            }
            Step::SetDefault(i) => {
                assert!(plugins.set_default_access("echo", &account(SUBJECTS[i]), &m.f.vault).unwrap().default);
                (has[i], default) = (true, Some(i));
            }
            Step::TakeAway(i) => {
                let taken = plugins.take_away_access("echo", &account(SUBJECTS[i]), &m.f.vault);
                match has[i] {
                    true => {
                        assert_eq!(taken.unwrap().account, account(SUBJECTS[i]), "step {n}");
                        has[i] = false;
                        if default == Some(i) {
                            let left: Vec<usize> = (0..SUBJECTS.len()).filter(|j| has[*j]).collect();
                            default = (left.len() == 1).then(|| left[0]);
                        }
                    }
                    false => assert_eq!(taken.unwrap_err().code(), "not_found", "step {n}"),
                }
            }
        }
        let listed = m.f.plugins.accesses(&m.f.vault, Some("echo"), None).unwrap();
        let mut said: Vec<(&str, bool)> = listed.iter().map(|a| (a.account.subject.as_str(), a.default)).collect();
        said.sort();
        let expected: Vec<(&str, bool)> =
            (0..SUBJECTS.len()).filter(|i| has[*i]).map(|i| (SUBJECTS[i], default == Some(i))).collect();
        assert_eq!(said, expected, "step {n}");
        let answer = m.fetch_as("GET", "/r/x", "{account:mock}", None);
        match default {
            Some(i) => assert!(m.last_had(&format!("at-{}", i + 1), None), "step {n}: not the default's token"),
            None => assert_eq!(answer["error"]["data"]["kind"], "access", "step {n}: {answer}"),
        }
    }
}

/// A redirect within the origin to where no scope of the access covers loses the token; one to
/// where a scope covers keeps it.
#[test]
fn a_redirect_outside_the_scopes_drops_the_token() {
    let m = mock_for(3600, "/userinfo", json!({}), &asking(&["read"], &[]));
    m.sign_in(who(json!("a"), None), None, &["read"]).0.unwrap();
    let kept = m.fetch_as("GET", "/r/go/r/there", "{account:mock}", None);
    assert_eq!(kept["result"]["body"], "/r/there Bearer at-1", "the token didn't go along");
    let dropped = m.fetch_as("GET", "/r/go/o/there", "{account:mock}", None);
    assert_eq!(dropped["result"]["body"], "/o/there -", "the token went where no scope covers");
}

/// The actions an `account` error a plugin passes on offers: signing in to an account of the
/// type for it, and making each one of the type the vault keeps its default.
fn resolving(accounts: &[&str]) -> Vec<Action> {
    let sign_in = json!({ "type": "mock", "for": "echo" });
    let mut actions = vec![Action::call("accounts.sign_in.begin", sign_in, "Sign in to a mock account")];
    for name in accounts {
        let params = json!({ "plugin": "echo", "account": account(name) });
        actions.push(Action::call("accounts.access.set_default", params, format!("Use {name}")));
    }
    actions
}

/// The action an `account` error a plugin passes on offers to sign in again as the account
/// `subject`, shown as `name`, for echo, allowing `scopes`.
fn signing_in_again(subject: &str, name: &str, scopes: &[&str]) -> Action {
    let params = json!({ "type": "mock", "with": WITH, "account": subject, "for": "echo", "scopes": scopes });
    Action::call("accounts.sign_in.begin", params, format!("Sign in again as {name}, allowing {}", scopes.join(", ")))
}

/// The action an `account` error a plugin passes on offers to sign in again as the account
/// `subject`, shown as `name`, once it's signed out: for echo, asking for `scopes` (its remembered
/// access's), which signing in restores.
fn signing_back_in(subject: &str, name: &str, scopes: &[&str]) -> Action {
    let params = json!({ "type": "mock", "with": WITH, "account": subject, "for": "echo", "scopes": scopes });
    Action::call("accounts.sign_in.begin", params, format!("Sign in again as {name}"))
}

/// The action an `account` error a plugin passes on offers to give echo's access to the account
/// `subject`, shown as `name`, `scopes` it was given what they ask.
fn giving(subject: &str, name: &str, scopes: &[&str]) -> Action {
    let params = json!({ "plugin": "echo", "account": account(subject), "scopes": scopes });
    Action::call("accounts.access.give", params, format!("Allow {} with {name}", scopes.join(", ")))
}

/// An account signed out, or whose session ended, takes echo's access with it: none lists, the
/// account lists signed out with the access remembered, and a request fails as `access` naming no
/// access, which passed on offers signing in again as the account, or to another, for echo; signed
/// in again for echo, its access is back as it was, with the new token.
#[test]
fn a_signed_out_accounts_access_lists_and_says_to_sign_in() {
    for losing in Losing::BOTH {
        let m = mock_for(3600, "/userinfo", json!({}), &asking(&["read"], &[]));
        let had = m.sign_in(who(json!("a"), Some("a@mock.example")), None, &[]).0.unwrap().access.unwrap();
        m.lose("a", losing);
        assert_eq!(m.f.plugins.accesses(&m.f.vault, None, None).unwrap(), [], "{losing:?}");
        let listing = m.f.plugins.accounts_and_accesses(&m.f.vault).unwrap();
        let listed: Vec<(&str, bool)> = listing.accounts.iter().map(|a| (a.name.as_str(), a.signed_in)).collect();
        assert_eq!((listed, &listing.remembered), (vec![("a@mock.example", false)], &vec![had.clone()]), "{losing:?}");
        let answer = m.fetch_as("GET", "/r/x", "{account:mock}", None);
        let failed = &answer["error"]["data"];
        assert_eq!((&failed["kind"], &failed["reason"]), (&json!("access"), &Value::Null), "{losing:?}: {answer}");
        assert!(failed["fields"].get("access").is_none(), "{losing:?}: {answer}");
        let e = m.passed_on("access", None, &failed["fields"]);
        assert_eq!((e.code(), e.reason()), ("account", Some(Reason::NoAccess)), "{losing:?}: {e}");
        let again = signing_back_in("a", "a@mock.example", &["read"]);
        assert_eq!(e.detail().actions, [vec![again], resolving(&[])].concat(), "{losing:?}");

        m.sign_in(who(json!("a"), Some("a@mock.example")), Some("a"), &["read"]).0.unwrap();
        let newest = format!("/r/x Bearer at-{}", m.state.lock().unwrap().issued);
        assert_eq!(m.fetch_as("GET", "/r/x", "{account:mock}", None)["result"]["body"], newest, "{losing:?}");
        assert_eq!(m.f.plugins.accesses(&m.f.vault, Some("echo"), None).unwrap(), [had], "{losing:?}: not as it was");
    }
}

/// For an account given what any of the mock type's scopes ask, echo's access to it and another
/// plugin's (each with any scopes, or none), signed out or its session ended or neither, and
/// signed in to again (for echo or not) asking for any scopes besides, the service answering a new
/// refresh token or none: the browser is asked to sign in as the account, for what the type always
/// asks, what the account was given, what every access's scopes ask (remembered, once it's lost)
/// and what's asked for besides; the refresh token it had is kept when the service answers none;
/// and one lost that no plugin had access to can't be signed in to again.
#[hegel::test(test_cases = 12)]
fn prop_signing_in_again_asks_for_what_every_access_needs(tc: TestCase) {
    let m = mock_for(30, "/userinfo", json!({}), &asking(&["read"], &["write", "peek"]));
    m.state.lock().unwrap().unscoped = true;
    let first = some(&tc);
    m.sign_in_for(None, who(json!("a"), None), None, &first).0.unwrap();
    // The scopes whose asks the sign-in again asks for.
    let mut named: Vec<String> = Vec::new();
    let echo = tc.draw(gs::booleans()).then(|| some(&tc));
    if let Some(extra) = &echo {
        let extra: Vec<String> = extra.iter().map(|s| s.to_string()).collect();
        named.extend(m.f.plugins.give_access("echo", &account("a"), &extra, &m.f.vault).unwrap().scopes);
    }
    let other = tc.draw(gs::booleans()).then(|| some(&tc));
    if let Some(scopes) = &other {
        let access = json!({ "id": "0a1b2c3d", "plugin": "other", "type": "mock", "account": account("a"),
                             "name": "a", "scopes": scopes, "default": true });
        m.edit("accounts.json", |book| book["accesses"].as_array_mut().unwrap().push(access));
        named.extend(scopes.iter().map(|s| s.to_string()));
    }
    let lost = tc.draw(gs::sampled_from(vec![None, Some(Losing::SignOut), Some(Losing::SessionEnds)]));
    match lost {
        Some(how) => m.lose("a", how),
        None => named.extend(first.iter().map(|s| s.to_string())),
    }
    let signed_out = lost.is_some();
    let refreshless = tc.draw(gs::booleans());
    m.state.lock().unwrap().refreshless = refreshless;
    let for_echo = tc.draw(gs::booleans());
    let added = some(&tc);
    let (done, opened) = m.sign_in_for(for_echo.then_some("echo"), who(json!("a"), None), Some("a"), &added);
    if signed_out && echo.is_none() && other.is_none() {
        assert_eq!(done.unwrap_err().code(), "not_found");
        return;
    }
    let done = done.unwrap();
    named.extend(added.iter().map(|s| s.to_string()));
    if for_echo {
        named.push("read".into());
    }
    let mut expected: Vec<&str> = named.iter().flat_map(|s| asks(s)).copied().chain(["openid"]).collect();
    expected.sort_unstable();
    expected.dedup();
    let mut asked: Vec<&str> = opened["scope"].split(' ').collect();
    asked.sort_unstable();
    assert_eq!((asked, opened["login_hint"].as_str()), (expected, "a"));
    // Refreshed with the refresh token it had, when the service answered none.
    let refreshes = !(refreshless && signed_out);
    assert_eq!(done.account.refreshes, refreshes);
    let token = m.token("a");
    let tokens: Vec<Got> = m.server.got().into_iter().filter(|g| g.target == "/token").collect();
    match refreshes {
        true => {
            assert!(token.is_ok_and(|t| t == "at-3"), "not refreshed");
            let spent = if refreshless { "rt-1" } else { "rt-2" };
            assert!(has(&form(tokens.last().unwrap()), "refresh_token", spent), "not the refresh token it had");
        }
        false => assert_eq!(token.unwrap_err().code(), "account"),
    }
}

/// What resolves an `access` or `scope` error a plugin passes on comes from its manifest and the
/// accounts and accesses the vault keeps, whatever type, plugin, account plugins or account its
/// fields name: of the scopes they say it needs, only those its manifest asks for are signed in
/// again for, as the account of its own access.
#[test]
fn actions_come_from_the_manifest_whatever_the_plugin_says() {
    let m = mock_for(3600, "/userinfo", json!({}), &asking(&["read"], &["write"]));
    m.sign_in_for(None, who(json!("a"), None), None, &[]).0.unwrap();
    let lying = json!({ "type": "evil", "for": "other", "account_plugins": ["evil-accounts"] });
    for (kind, reason) in [("access", Reason::NoAccess), ("scope", Reason::MissingScope)] {
        let e = m.passed_on(kind, None, &lying);
        assert_eq!((e.code(), e.reason()), ("account", Some(reason)), "{e}");
        assert_eq!(e.detail().actions, resolving(&["a"]), "{kind}");
        assert_eq!(e.to_string(), "it can't (the Echo plugin)");
    }
    // Given `read` of a, which was given `read write`: giving it `write` too helps, and only that.
    m.sign_in_for(None, who(json!("b"), None), None, &[]).0.unwrap();
    m.f.plugins.give_access("echo", &account("a"), &[], &m.f.vault).unwrap();
    let forged = json!({ "plugin": WITH, "subject": "b" });
    for (needs, more) in [(json!(["peek", "nope"]), None), (json!(["write", "peek"]), Some("write"))] {
        let fields = json!({ "type": "mock", "account": forged, "access": "0a1b2c3d", "needs": needs });
        let e = m.passed_on("scope", None, &fields);
        let more = more.map(|scope| giving("a", "a", &[scope]));
        assert_eq!(e.detail().actions, [more.into_iter().collect(), resolving(&["a", "b"])].concat(), "{needs}");
    }
}

/// How a request echo makes through its access to the account `a` fails, in
/// [`prop_a_request_an_access_cant_serve_fails_as_the_host_passes_it_on`].
#[derive(Debug, Clone, Copy)]
enum Failing {
    /// Echo has no access to it.
    NoAccess,
    /// It's signed out.
    SignedOut,
    /// Its session ended before: its token expired, and the service wouldn't refresh it.
    SessionEnded,
    /// Its token expires as the request is made, and the service won't refresh it any more.
    Refused,
    /// Its token expired, and the service can't refresh it now.
    Unavailable,
    /// The account plugin it was signed in through isn't installed any more.
    Uninstalled,
    /// The access lacks the scope echo needs.
    Missing,
    /// None of the access's scopes covers the request.
    Uncovered,
    /// The account wasn't given what the scope covering the request asks.
    Ungranted,
    /// The request names a type echo doesn't ask for.
    Unasked,
}

/// An account plugin that isn't installed.
const GONE: &str = "gone-accounts";

/// For every way a request echo makes through its access to an account can fail (no access, the
/// account signed out or its session ended before, the service ending it as the request is made,
/// a refresh the service can't make now, its account plugin gone, a scope missing, not covering or
/// not given, a type it doesn't ask for), its token placed either way and the access named by
/// type or by its id: the request fails before it's sent, as `access` (an account lost before
/// took the access with it; `signed_out` when the service ends it then), `scope`, `external` (the
/// service's failure) or `invalid`, an account failure naming the type and the account plugins;
/// an account the service signed out is forgotten, one it couldn't refresh kept; and echo passing
/// an `access` or `scope` failure on, whatever type it says, is an `account` error (not signed in,
/// no access, a missing scope) offering what its manifest and the vault resolve it with.
#[hegel::test(test_cases = 2)]
fn prop_a_request_an_access_cant_serve_fails_as_the_host_passes_it_on(tc: TestCase) {
    use Failing::*;
    let all =
        [NoAccess, SignedOut, SessionEnded, Refused, Unavailable, Uninstalled, Missing, Uncovered, Ungranted, Unasked];
    for failing in all {
        let query = tc.draw(gs::sampled_from(vec![None, Some("access_token")]));
        let place = query.map_or(json!({}), |name| json!({ "token": { "query": name } }));
        let expiring = matches!(failing, Refused | Unavailable);
        let m = mock_for(if expiring { 0 } else { 3600 }, "/userinfo", place, &asking(&["read"], &["write"]));
        m.state.lock().unwrap().unscoped = true;
        let for_echo = (!matches!(failing, NoAccess)).then_some("echo");
        m.sign_in_for(for_echo, who(json!("a"), None), None, &["read"]).0.unwrap();
        let edit = |change: &dyn Fn(&mut Value)| m.edit("accounts.json", change);
        match failing {
            SignedOut => m.lose("a", Losing::SignOut),
            SessionEnded => m.lose("a", Losing::SessionEnds),
            Refused => m.state.lock().unwrap().refuses = Some(("invalid_grant".into(), "spent".into())),
            Unavailable => m.state.lock().unwrap().refuses = Some(("temporarily_unavailable".into(), "later".into())),
            Uninstalled => edit(&|kept| {
                kept["accounts"][0]["plugin"] = json!(GONE);
                kept["accesses"][0]["account"]["plugin"] = json!(GONE);
            }),
            Missing => edit(&|kept| kept["accesses"][0]["scopes"] = json!([])),
            Ungranted => drop(m.f.plugins.give_access("echo", &account("a"), &["write".into()], &m.f.vault).unwrap()),
            NoAccess | Uncovered | Unasked => {}
        }
        let (method, path) = match failing {
            Uncovered => ("GET", "/o/x"),
            Ungranted => ("POST", "/w/x"),
            _ => ("GET", "/r/x"),
        };
        let id = m.f.plugins.accesses(&m.f.vault, Some("echo"), None).unwrap().first().map(|a| a.id.clone());
        let by_id = tc.draw(gs::booleans());
        let named = match (by_id, id) {
            _ if matches!(failing, Unasked) => "{account:other}".to_string(),
            (true, Some(id)) => format!("{{account:mock/{id}}}"),
            _ => "{account:mock}".to_string(),
        };
        let answer = m.fetch_as(method, path, &named, query);
        let said = format!("{failing:?} {method} {path} as {named}: {answer}");
        assert!(!m.server.got().iter().any(|g| g.target.starts_with(path)), "sent: {said}");
        let e = &answer["error"]["data"];
        let (kind, reason) = match failing {
            NoAccess | Uninstalled | SignedOut | SessionEnded => ("access", None),
            Refused => ("access", Some("signed_out")),
            Unavailable => ("external", None),
            Missing | Uncovered | Ungranted => ("scope", None),
            Unasked => ("invalid", None),
        };
        assert_eq!((e["kind"].as_str(), e["reason"].as_str()), (Some(kind), reason), "{said}");
        let kept = m.listed();
        assert_eq!(kept.is_empty(), matches!(failing, SignedOut | SessionEnded | Refused), "{said}");
        assert!(!m.leaked(&[answer["error"].clone()]), "a token is out: {said}");
        let message = match kind {
            "external" => "signing in to Mock: temporarily_unavailable: later",
            "invalid" => "\"other\" isn't an account type it asks for",
            _ => "",
        };
        if !message.is_empty() {
            assert_eq!(answer["error"]["message"], message, "{said}");
            continue;
        }
        // Those installed when its own isn't.
        assert_eq!((&e["fields"]["type"], &e["fields"]["account_plugins"]), (&json!("mock"), &json!([WITH])), "{said}");
        let lying = tc.draw(gs::booleans());
        let fields = if lying { json!({ "type": "evil" }) } else { e["fields"].clone() };
        let passed = m.passed_on(kind, reason, &fields);
        let resolves = match reason {
            Some(_) => Reason::NotSignedIn,
            None if kind == "access" => Reason::NoAccess,
            None => Reason::MissingScope,
        };
        assert_eq!((passed.code(), passed.reason()), ("account", Some(resolves)), "{said}");
        // Giving echo's access what its request was refused, when the account was given it, else
        // signing in again as the account, when that gives it. Once the account is lost (the
        // service ending its session mid-request too), signing in again restores echo's
        // remembered access.
        let mut actions: Vec<Action> = match failing {
            Ungranted => vec![signing_in_again("a", "a", &["write"])],
            SignedOut | SessionEnded | Refused => vec![signing_back_in("a", "a", &["read"])],
            Missing if !lying => vec![giving("a", "a", &["read"])],
            _ => Vec::new(),
        };
        actions.extend(resolving(&[]));
        for k in &kept {
            let params = json!({ "plugin": "echo", "account": { "plugin": k.plugin, "subject": k.subject } });
            actions.push(Action::call("accounts.access.set_default", params, format!("Use {}", k.name)));
        }
        assert_eq!(passed.detail().actions, actions, "{said}");
    }
}

/// What the mock service answers a request echo makes through its access, in
/// [`prop_a_refused_token_is_refreshed_once_then_given_up`].
#[derive(Debug, Clone, Copy, PartialEq)]
enum Reply {
    /// 401, saying nothing more.
    Unauthorized,
    /// 401, its challenge saying `error="invalid_token"`.
    InvalidToken,
    /// This status, its challenge saying `error="insufficient_scope"` for the service's `write`.
    Insufficient(u16),
    /// 403, Google's body saying `ACCESS_TOKEN_SCOPE_INSUFFICIENT`.
    Google,
    /// 403, its body saying only `insufficientPermissions`.
    Forbidden,
    /// 200.
    Fine,
}

impl Reply {
    fn status(self) -> u16 {
        match self {
            Reply::Unauthorized | Reply::InvalidToken => 401,
            Reply::Insufficient(status) => status,
            Reply::Google | Reply::Forbidden => 403,
            Reply::Fine => 200,
        }
    }

    fn reply(self) -> super::net::Reply {
        let challenge = |said: &str| vec![("WWW-Authenticate", format!("Bearer realm=\"mock\", {said}"))];
        let headers = match self {
            Reply::InvalidToken => challenge(r#"error="invalid_token", error_description="revoked""#),
            Reply::Insufficient(_) => challenge(r#"error="insufficient_scope", scope="write""#),
            _ => Vec::new(),
        };
        let body = match self {
            Reply::Google => json!({ "error": { "code": 403, "errors": [{ "reason": "insufficientPermissions" }],
                                                "details": [{ "reason": "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } }),
            Reply::Forbidden => {
                json!({ "error": { "code": 403, "errors": [{ "reason": "insufficientPermissions" }] } })
            }
            _ => json!({ "said": self.status() }),
        };
        super::net::Reply { status: self.status(), headers, body: body.to_string().into_bytes() }
    }

    /// The scopes the service says the token lacks, by echo's names, when it says that's why.
    fn needs(self) -> Option<&'static [&'static str]> {
        match self {
            Reply::Insufficient(_) => Some(&["write"]),
            Reply::Google => Some(&["read"]),
            _ => None,
        }
    }
}

/// How the account's token refreshes in [`prop_a_refused_token_is_refreshed_once_then_given_up`].
#[derive(Debug, Clone, Copy, PartialEq)]
enum Refreshing {
    Refreshes,
    /// It has no refresh token.
    Never,
    /// The service refuses its refresh token (`invalid_grant`).
    Refused,
}

/// For a request echo makes through its access to an account (its token in the header or the
/// query, and redirected to where no scope covers or not), and anything the service answers it
/// with twice (refusing the token, saying it lacks a scope in a challenge or Google's body,
/// forbidding it otherwise, or answering): an answer to a request that still had the token
/// refusing it (a 401) gets the token refreshed once and the request sent again, its answer
/// passed on; a 401 that isn't sent again (the second, or the first without a refresh token) is
/// passed on too, signing the account out only when it says `invalid_token`, and otherwise the
/// next request still gets the token. An account whose refresh token the service refuses is
/// signed out, failing `access` (`signed_out`); one the service says lacks a scope fails
/// `scope`, naming what signing in again needs to allow, and is no longer given what the
/// service named (else what those ask); anything else, and any answer once the token was
/// dropped, is passed on. No request is sent more than twice, and no token gets out.
#[hegel::test(test_cases = 24)]
fn prop_a_refused_token_is_refreshed_once_then_given_up(tc: TestCase) {
    let query = tc.draw(gs::sampled_from(vec![None, Some("access_token")]));
    let place = query.map_or(json!({}), |name| json!({ "token": { "query": name } }));
    let m = mock_for(3600, "/userinfo", place, &asking(&["read"], &["write"]));
    let refreshing = tc.draw(gs::sampled_from(vec![Refreshing::Refreshes, Refreshing::Never, Refreshing::Refused]));
    m.state.lock().unwrap().refreshless = refreshing == Refreshing::Never;
    m.sign_in(who(json!("a"), None), None, &[]).0.unwrap();
    let all = vec![
        Reply::Unauthorized,
        Reply::InvalidToken,
        Reply::Insufficient(401),
        Reply::Insufficient(403),
        Reply::Google,
        Reply::Forbidden,
        Reply::Fine,
    ];
    let replies = tc.draw(gs::vecs(gs::sampled_from(all)).min_size(1).max_size(2));
    let redirected = tc.draw(gs::booleans());
    {
        let mut s = m.state.lock().unwrap();
        s.script = replies.iter().map(|r| r.reply()).collect();
        if refreshing == Refreshing::Refused {
            s.refuses = Some(("invalid_grant".into(), "spent".into()));
        }
    }
    let path = if redirected { "/r/go/o/x" } else { "/r/x" };
    let answer = m.fetch_as("GET", path, "{account:mock}", query);
    let said = format!("{replies:?} {refreshing:?} redirected {redirected} {query:?}: {answer}");

    let at = if redirected { "/o/x" } else { "/r/x" };
    let sent: Vec<Got> = m.server.got().into_iter().filter(|g| g.target.starts_with(at)).collect();
    let refreshed = m.refreshes();
    let refused = !redirected && matches!(replies[0], Reply::Unauthorized | Reply::InvalidToken);
    let again = refused && refreshing == Refreshing::Refreshes;
    let last = if again { replies.get(1).copied().unwrap_or(Reply::Fine) } else { replies[0] };
    assert_eq!(sent.len(), if again { 2 } else { 1 }, "{said}");
    assert_eq!(refreshed, usize::from(refused && refreshing != Refreshing::Never), "{said}");
    if again {
        assert_eq!(sent_at(&sent[1]), Some(2), "{said}: not sent again with the token refreshed");
    }
    let refresh_refused = refused && refreshing == Refreshing::Refused;
    let signed_out = refresh_refused || (refused && last == Reply::InvalidToken);
    let kept = m.listed();
    assert_eq!(kept.is_empty(), signed_out, "{said}");
    let e = &answer["error"]["data"];
    match last.needs().filter(|_| !redirected) {
        _ if refresh_refused => {
            assert_eq!((e["kind"].as_str(), e["reason"].as_str()), (Some("access"), Some("signed_out")), "{said}")
        }
        Some(needs) => {
            assert_eq!((e["kind"].as_str(), &e["fields"]["needs"]), (Some("scope"), &json!(needs)), "{said}");
            assert!(answer["result"].is_null(), "{said}: its body passed on");
            let lost = if last == Reply::Google { "read" } else { "write" };
            assert!(!kept[0].scopes.iter().any(|s| s == lost), "{said}: still allowed {lost}");
        }
        None => assert_eq!(answer["result"]["status"], last.status(), "{said}"),
    }
    let mut answers = vec![answer["error"].clone()];
    if refused && !signed_out && last.needs().is_none() {
        m.state.lock().unwrap().script.clear();
        let next = m.fetch_as("GET", "/r/x", "{account:mock}", query);
        assert_eq!(next["result"]["status"], 200, "{said}: then {next}");
        let got = m.server.got().into_iter().rfind(|g| g.target.starts_with("/r/x"));
        assert_eq!(got.as_ref().and_then(sent_at), Some(1 + usize::from(again)), "{said}: then not sent its token");
        answers.push(next["error"].clone());
    }
    // What the service answered is the service's: it echoes the token it got.
    assert!(!m.leaked(&answers), "a token is out: {said}");
}

/// For a token placed either way, an access naming a scope its account type no longer has still
/// serves the requests its other scopes cover; and a plugin run without a vault has no access to
/// any account.
#[hegel::test(test_cases = 2)]
fn prop_a_scope_the_type_no_longer_has_is_passed_over(tc: TestCase) {
    let query = tc.draw(gs::sampled_from(vec![None, Some("access_token")]));
    let place = query.map_or(json!({}), |name| json!({ "token": { "query": name } }));
    let m = mock_for(3600, "/userinfo", place, &asking(&["read"], &[]));
    m.sign_in(who(json!("a"), None), None, &["read"]).0.unwrap();
    // Run without a vault first: a plugin keeps the vault it was started with.
    let url = format!("{}/r/x", m.server.url);
    let fetch = match query {
        Some(name) => json!({ "url": format!("{url}?{name}={{account:mock}}") }),
        None => json!({ "url": url, "headers": { "Authorization": "{account:mock}" } }),
    };
    let unstored = m.f.plugins.run_command(
        "echo",
        "echo",
        json!({ "fetch": fetch }),
        m.f.context(),
        None,
        &Ctx::silent(),
        &|_| {},
    );
    let CommandOutput::Headless(answer) = unstored.unwrap() else { panic!("not an answer") };
    assert_eq!(answer["error"]["message"], "it has no access to a mock account without a vault", "{answer}");
    m.f.plugins.shutdown();

    m.edit("accounts.json", |kept| kept["accesses"][0]["scopes"] = json!(["gone", "read"]));
    let answer = m.fetch_as("GET", "/r/x", "{account:mock}", query);
    assert_eq!(answer["result"]["status"], 200, "{answer}");
    assert!(m.last_had("at-1", query), "not sent the token");
}

/// For an account signed in as anyone: a plugin that doesn't ask for its type isn't given access
/// to it, nor made to use it by default; no plugin is given access to an account the vault doesn't
/// keep; and a plugin that isn't there is said not to be.
#[hegel::test(test_cases = 2)]
fn prop_access_is_given_only_to_what_a_plugin_asks_for(tc: TestCase) {
    let subject = tc.draw(gs::sampled_from(vec!["a", "42"]));
    let m = mock_for(3600, "/userinfo", json!({}), &with_capabilities(&["net:127.0.0.1"]));
    m.sign_in_for(None, who(json!(subject), None), None, &[]).0.unwrap();
    let (plugins, vault) = (&m.f.plugins, &m.f.vault);
    let unasked = "the echo plugin doesn't ask for mock accounts";
    assert_eq!(plugins.give_access("echo", &account(subject), &[], vault).unwrap_err().to_string(), unasked);
    assert_eq!(plugins.set_default_access("echo", &account(subject), vault).unwrap_err().to_string(), unasked);
    for e in [
        plugins.give_access("echo", &account("nobody"), &[], vault).unwrap_err(),
        plugins.set_default_access("echo", &account("nobody"), vault).unwrap_err(),
    ] {
        assert_eq!(e.to_string(), format!("not found: the account \"nobody\" signed in through the {WITH} plugin"));
    }
    for e in [
        plugins.give_access("nope", &account(subject), &[], vault).unwrap_err(),
        plugins.set_default_access("nope", &account(subject), vault).unwrap_err(),
    ] {
        assert_eq!(e.code(), "not_found", "{e}");
    }
    assert!(plugins.accesses(vault, None, None).unwrap().is_empty());
}

/// For any order of the accounts it's given, the echo plugin made to use one by default is given
/// access to it first when it has none; and once its default is taken away, the one access left
/// is its default.
#[hegel::test(test_cases = 2)]
fn prop_the_one_access_left_is_the_default(tc: TestCase) {
    let first = tc.draw(gs::integers::<usize>().max_value(1));
    let (one, other) = (SUBJECTS[first], SUBJECTS[1 - first]);
    let m = mock_for(3600, "/userinfo", json!({}), &asking(&["read"], &[]));
    for subject in [one, other] {
        m.sign_in_for(None, who(json!(subject), None), None, &[]).0.unwrap();
    }
    let (plugins, vault) = (&m.f.plugins, &m.f.vault);
    assert!(plugins.give_access("echo", &account(one), &[], vault).unwrap().default);
    let made = plugins.set_default_access("echo", &account(other), vault).unwrap();
    assert_eq!((made.default, made.scopes.as_slice()), (true, ["read".to_string()].as_slice()));
    plugins.take_away_access("echo", &account(other), vault).unwrap();
    let left = plugins.accesses(vault, Some("echo"), None).unwrap();
    assert_eq!(left.iter().map(|a| (a.account.subject.as_str(), a.default)).collect::<Vec<_>>(), [(one, true)]);
}

/// The other account plugin of [`prop_actions_pass_over_what_isnt_the_types`], providing the
/// type `other`.
const OTHER: &str = "other-accounts";

/// For an `access` error a plugin passes on that needs a scope it asks for and one the type
/// doesn't have, through an access with `read` or without: only `read` is offered (given to the
/// access, or signed in again for when it has it), besides signing in for the plugin and using
/// each account of the type; and an access whose account was signed in through an account plugin
/// that doesn't provide the type is offered only those two.
#[hegel::test(test_cases = 2)]
fn prop_actions_pass_over_what_isnt_the_types(tc: TestCase) {
    let manifests = |server: &str| {
        let manifest = crate::mock_oauth::account_plugin(server, &format!("{server}/userinfo"), json!({}));
        vec![manifest, keys_plugin(server, OTHER, "other")]
    };
    let m = mock_among(3600, manifests, &asking(&["read"], &["nope"]), options());
    m.sign_in(who(json!("a"), None), None, &[]).0.unwrap();
    let scopes = tc.draw(gs::sampled_from(vec![json!([]), json!(["read"])]));
    m.edit("accounts.json", |kept| kept["accesses"][0]["scopes"] = scopes.clone());
    let fields = json!({ "type": "mock", "needs": ["read", "nope"] });
    let use_a = resolving(&["a"]);
    // Giving the access `read`, which the account was given, else signing in again for it.
    let more = match scopes.as_array().unwrap().is_empty() {
        true => giving("a", "a", &["read"]),
        false => signing_in_again("a", "a", &["read"]),
    };
    assert_eq!(m.passed_on("access", None, &fields).detail().actions, [vec![more], use_a.clone()].concat());
    m.edit("accounts.json", |kept| kept["accesses"][0]["account"]["plugin"] = json!(OTHER));
    assert_eq!(m.passed_on("access", None, &fields).detail().actions, use_a);
}

/// How echo's account stands in [`prop_unready_says_what_keeps_each_type_from_use`].
#[derive(Debug, Clone, Copy, PartialEq)]
enum Standing {
    Ready,
    /// It has no access.
    NoAccess,
    SignedOut,
    /// Its session ended: its token expired, and the service wouldn't refresh it.
    SessionEnded,
    /// The keychain lost its tokens, the access still there.
    Lost,
    /// Its account plugin isn't installed.
    Gone,
    /// Its access lacks the scope it needs.
    Ungiven,
    /// The account wasn't given what that scope asks.
    Ungranted,
    /// The account isn't refreshed, and signs itself out within the hour.
    Expiring,
}

/// For an account signed in as anyone, each way it can stand for the echo plugin needing `read`
/// of it: what keeps echo from using it is said first of [`Unready`]'s, for the type, and starting
/// its vault destination fails as an `account` error saying why (not signed in, no access or a
/// missing scope), or starts when nothing keeps it. An account signed out, or whose session ended,
/// took echo's access with it, and one whose tokens the keychain lost is signed out with the
/// access still there. One signing itself out within the hour is due a warning, and one signed out
/// that echo had access to still lists, signed out.
#[hegel::test(test_cases = 2)]
fn prop_unready_says_what_keeps_each_type_from_use(tc: TestCase) {
    use Standing::*;
    use locallibrary::plugin::Unready;
    let subject = tc.draw(gs::sampled_from(vec!["a", "42"]));
    for standing in [Ready, NoAccess, SignedOut, SessionEnded, Lost, Gone, Ungiven, Ungranted, Expiring] {
        let m =
            mock_for(if standing == Expiring { 1800 } else { 3600 }, "/userinfo", json!({}), &asking(&["read"], &[]));
        {
            let mut s = m.state.lock().unwrap();
            s.refreshless = standing == Expiring;
            s.gives = (standing == Ungranted).then(|| vec!["write".into()]);
        }
        let plugin = (standing != NoAccess).then_some("echo");
        m.sign_in_for(plugin, who(json!(subject), None), None, &[]).0.unwrap();
        match standing {
            SignedOut => m.lose(subject, Losing::SignOut),
            SessionEnded => m.lose(subject, Losing::SessionEnds),
            Lost => std::fs::remove_file(m.f.vault.root().join("secrets/accounts.json")).unwrap(),
            Gone => {
                m.edit("accounts.json", |kept| {
                    kept["accounts"][0]["plugin"] = json!(GONE);
                    kept["accesses"][0]["account"]["plugin"] = json!(GONE);
                });
                // Its tokens kept as its account plugin's.
                m.edit("secrets/accounts.json", |kept| {
                    let key = format!("account:{WITH}:{subject}");
                    let tokens = kept.as_object_mut().unwrap().remove(&key).unwrap();
                    kept[key.replace(WITH, GONE)] = tokens;
                });
            }
            Ungiven => m.edit("accounts.json", |kept| kept["accesses"][0]["scopes"] = json!([])),
            _ => {}
        }
        let said = format!("{standing:?} as {subject}");
        let unready = m.f.plugins.unready("echo", &m.f.vault).unwrap();
        let access = m.f.plugins.accesses(&m.f.vault, Some("echo"), None).unwrap().first().cloned();
        assert_eq!(access.is_none(), matches!(standing, NoAccess | SignedOut | SessionEnded), "{said}");
        let expected = access.clone().map(|a| match standing {
            Lost => Unready::SignedOut(a),
            Ungiven => Unready::Ungiven(a, vec!["read".into()]),
            Ungranted => Unready::Ungranted(a, vec!["read".into()]),
            Expiring => Unready::Expiring(a),
            _ => Unready::NoAccess("mock".into()),
        });
        let expected = match standing {
            Ready => Vec::new(),
            _ => vec![expected.unwrap_or_else(|| Unready::NoAccess("mock".into()))],
        };
        assert_eq!(unready, expected, "{said}");
        assert!(unready.iter().all(|u| u.kind() == "mock"), "{said}");
        let started = m.f.plugins.vault_destination("echo:folder", Some(&m.f.vault));
        let reason = match standing {
            Ready => None,
            NoAccess | Gone | SignedOut | SessionEnded => Some(Reason::NoAccess),
            Lost | Expiring => Some(Reason::NotSignedIn),
            Ungiven | Ungranted => Some(Reason::MissingScope),
        };
        match reason {
            None => drop(started.unwrap()),
            Some(reason) => {
                let e = started.err().unwrap();
                assert_eq!((e.code(), e.reason()), ("account", Some(reason)), "{said}: {e}");
            }
        }
        if standing == Expiring {
            let e = m.f.plugins.vault_destination("echo:folder", Some(&m.f.vault)).err().unwrap();
            assert_eq!(
                e.to_string(),
                format!("the mock account {subject} won't stay signed in long enough: sign in again")
            );
        }
        let listed = m.f.plugins.accounts_and_accesses(&m.f.vault).unwrap().accounts;
        let now = loclib_model::timestamp::now();
        let due: Vec<(bool, bool)> = listed.iter().map(|a| (a.signed_in, a.due_soon(now))).collect();
        let expected = match standing {
            SignedOut | SessionEnded | Lost => vec![(false, false)],
            Expiring => vec![(true, true)],
            _ => vec![(true, false)],
        };
        assert_eq!(due, expected, "{said}");
    }
}
