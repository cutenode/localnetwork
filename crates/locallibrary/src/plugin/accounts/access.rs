//! Accesses: the scopes of an account a plugin was given, kept beside the accounts (see [`kept`]).
//! Signing out of an account, or its session ending, removes every plugin's access to it, which
//! is remembered until it's restored (see [`super::restore`]). A plugin has one access to an
//! account at most, and of each type it asks for one default at most, which `{account:<type>}`
//! names: the first it's given, or the one left when the default is taken away.

use indexmap::IndexSet;
use loclib_plugin::{AccountNeed, Manifest, Scope, a_or_an};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

use super::kept::{self, Book, Kept};
use crate::error::Action;
use crate::plugin::Plugins;
use crate::plugin::process::{Host, Plugin};
use crate::store::Store;
use crate::{Error, Result};

/// The scopes of an account a plugin was given.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
pub struct Access {
    /// 8 lowercase hex digits, which `{account:<type>/<id>}` names it by.
    pub id: String,
    /// The plugin given it.
    pub plugin: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub account: AccountId,
    /// What the account is shown as, kept so an access remembered of one signed out still says.
    pub name: String,
    /// The type's scopes, by name.
    pub scopes: Vec<String>,
    /// It's the plugin's default for the type: `{account:<type>}` names it.
    #[serde(default)]
    pub default: bool,
    /// The scopes (by name) the user declined when the plugin asked for them, or a sign-in for it
    /// asked the service for and the service didn't grant all they ask, until it's given them
    /// again: the plugin isn't asked about them till then. Those it needs are in `scopes` too, and
    /// still can't be used.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub declined: Vec<String>,
}

/// An account kept in a store: the account plugin that signed it in, and its subject there.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct AccountId {
    pub plugin: String,
    pub subject: String,
}

impl Access {
    /// Gives it `scopes` besides those it has, remembering that `declined` were declined (and no
    /// longer any it's given).
    pub(super) fn more(&mut self, scopes: &[String], declined: &[String]) {
        let mut all: IndexSet<String> = self.scopes.drain(..).collect();
        all.extend(scopes.iter().cloned());
        self.scopes = all.into_iter().collect();
        let mut still: IndexSet<String> = self.declined.drain(..).filter(|s| !scopes.contains(s)).collect();
        still.extend(declined.iter().cloned());
        self.declined = still.into_iter().collect();
    }
}

impl AccountId {
    pub(super) fn of(k: &Kept) -> AccountId {
        AccountId { plugin: k.plugin.clone(), subject: k.subject.clone() }
    }
}

/// A new access's id: 8 random lowercase hex digits, none of `taken`'s.
pub(super) fn new_id(taken: &[Access]) -> String {
    loop {
        let id = uuid::Uuid::new_v4().simple().to_string()[..8].to_string();
        if !taken.iter().any(|a| a.id == id) {
            return id;
        }
    }
}

impl Book {
    /// Gives `plugin` access to `k`'s `scopes` besides those it has, remembering that the service
    /// `declined` those (and no longer any it's given): the access it has, or a new one, its
    /// default for the type when it has none of the type.
    pub(super) fn give(&mut self, plugin: &str, k: &Kept, scopes: &[String], declined: &[String]) -> Access {
        let account = AccountId::of(k);
        let i = match self.accesses.iter().position(|a| a.plugin == plugin && a.account == account) {
            Some(i) => i,
            None => {
                let first = !self.accesses.iter().any(|a| a.plugin == plugin && a.kind == k.kind);
                let id = new_id(&self.accesses);
                let (plugin, kind, name) = (plugin.into(), k.kind.clone(), k.name.clone());
                let (scopes, declined) = (Vec::new(), Vec::new());
                self.accesses.push(Access { id, plugin, kind, account, name, scopes, default: first, declined });
                self.accesses.len() - 1
            }
        };
        self.accesses[i].more(scopes, declined);
        self.accesses[i].clone()
    }

    /// The accesses to `k` say what it's shown as now.
    pub(super) fn renamed(&mut self, k: &Kept) {
        let account = AccountId::of(k);
        self.accesses.iter_mut().filter(|a| a.account == account).for_each(|a| a.name.clone_from(&k.name));
    }

    /// Where `plugin`'s access to `account` is, if it has one.
    fn access(&self, plugin: &str, account: &AccountId) -> Option<usize> {
        self.accesses.iter().position(|a| a.plugin == plugin && a.account == *account)
    }
}

impl Plugin {
    /// What it asks for of accounts of type `kind`.
    pub(crate) fn needs(&self, kind: &str) -> Result<&AccountNeed> {
        let id = &self.manifest.id;
        let need = self.manifest.accounts.iter().find(|n| n.name == kind);
        need.ok_or_else(|| Error::invalid(format!("the {id} plugin doesn't ask for {kind} accounts")))
    }

    /// The scopes of type `kind` it's given when it's given `asked`: those it needs, and those of
    /// `asked` it can do without. One it doesn't ask for is refused.
    pub(super) fn scopes_given(&self, kind: &str, asked: &[String]) -> Result<Vec<String>> {
        let need = self.needs(kind)?;
        let optional: Vec<&String> = need.optional.iter().flat_map(|o| &o.scopes).collect();
        if let Some(other) = asked.iter().find(|s| !need.scopes.contains(s) && !optional.contains(s)) {
            let id = &self.manifest.id;
            return Err(Error::invalid(format!("the {id} plugin doesn't ask for the {kind} scope {other:?}")));
        }
        let mut given: IndexSet<String> = need.scopes.iter().cloned().collect();
        given.extend(asked.iter().cloned());
        Ok(given.into_iter().collect())
    }
}

impl Plugins {
    /// The accesses `store` keeps: `plugin`'s when it's given, those to `account` when it's given.
    pub fn accesses(&self, store: &Store, plugin: Option<&str>, account: Option<&AccountId>) -> Result<Vec<Access>> {
        let of = |a: &Access| plugin.is_none_or(|p| a.plugin == p) && account.is_none_or(|x| a.account == *x);
        Ok(kept::read(store)?.accesses.into_iter().filter(of).collect())
    }

    /// Gives `plugin` access to `account` (one `store` keeps): to the scopes it needs of the
    /// account's type, and those of `scopes` it can do without, besides what it has, none of them
    /// declined any more. Its first access of the type is its default. An account signed out is
    /// refused: signing in to it again gives its access back (see [`Plugins::restore_access`]).
    pub fn give_access(&self, plugin: &str, account: &AccountId, scopes: &[String], store: &Store) -> Result<Access> {
        let slot = self.slot(plugin)?;
        kept::update(store, |book| {
            let k = book.account(&account.plugin, &account.subject).cloned();
            let k = k.ok_or_else(|| book.unkept(account))?;
            let given = slot.scopes_given(&k.kind, scopes)?;
            Ok(book.give(plugin, &k, &given, &[]))
        })
    }

    /// Makes `plugin`'s access to `account` its default for the account's type, giving it access
    /// first (to the scopes it needs) when it has none.
    pub fn set_default_access(&self, plugin: &str, account: &AccountId, store: &Store) -> Result<Access> {
        let slot = self.slot(plugin)?;
        kept::update(store, |book| {
            let i = match book.access(plugin, account) {
                Some(i) => i,
                None => {
                    let k = book.account(&account.plugin, &account.subject).cloned();
                    let k = k.ok_or_else(|| book.unkept(account))?;
                    let given = slot.scopes_given(&k.kind, &[])?;
                    book.give(plugin, &k, &given, &[]);
                    book.accesses.len() - 1
                }
            };
            let kind = book.accesses[i].kind.clone();
            for a in book.accesses.iter_mut().filter(|a| a.plugin == plugin && a.kind == kind) {
                a.default = a.account == *account;
            }
            Ok(book.accesses[i].clone())
        })
    }

    /// Takes `plugin`'s access to `account` away: what it was. When it was the default for its
    /// type and the plugin has one access of the type left, that one is.
    pub fn take_away_access(&self, plugin: &str, account: &AccountId, store: &Store) -> Result<Access> {
        kept::update(store, |book| {
            let i = book.access(plugin, account).ok_or_else(|| {
                Error::NotFound(format!("the {plugin} plugin's access to {:?} ({})", account.subject, account.plugin))
            })?;
            let taken = book.accesses.remove(i);
            let mut left: Vec<&mut Access> =
                book.accesses.iter_mut().filter(|a| a.plugin == plugin && a.kind == taken.kind).collect();
            if let [only] = left.as_mut_slice() {
                only.default |= taken.default;
            }
            Ok(taken)
        })
    }
}

/// What resolves a plugin (its `manifest`) having no access, or not enough, to an account of
/// type `kind` (one it asks for; any it asks for when it doesn't), as its error `said`: giving its
/// access more, or signing in again as its account (see [`more_of`]), signing in to one for it,
/// and making each `store` keeps of the type its default.
pub(crate) fn actions(
    host: &Host,
    manifest: &Manifest,
    kind: Option<&str>,
    store: Option<&Store>,
    said: &Map<String, Value>,
) -> Vec<Action> {
    let asked = manifest.accounts.iter().map(|n| n.name.as_str());
    let kinds: Vec<&str> = match kind.filter(|k| manifest.accounts.iter().any(|n| n.name == *k)) {
        Some(kind) => vec![kind],
        None => asked.collect(),
    };
    let book = store.and_then(|s| kept::read(s).ok()).unwrap_or_default();
    let plugin = &manifest.id;
    let mut actions = Vec::new();
    for kind in kinds {
        actions.extend(more_of(host, manifest, kind, &book, said).into_iter().flatten());
        let begin = json!({ "type": kind, "for": plugin });
        actions.push(Action::call("accounts.sign_in.begin", begin, format!("Sign in to {} account", a_or_an(kind))));
        for k in book.accounts.iter().filter(|k| k.kind == kind) {
            let params = json!({ "plugin": plugin, "account": AccountId::of(k) });
            actions.push(Action::call("accounts.access.set_default", params, format!("Use {}", k.name)));
        }
    }
    actions
}

/// Giving the plugin (its `manifest`) more of the account of its access of type `kind` that its
/// error `said` it used, else its default (one remembered of an account signed out when it has
/// none): giving the access the scopes the error says it `needs` that it hasn't and the account
/// was granted what they ask, and signing in again as the account when that can give it more: the
/// account is signed out (signing in again restores the access, see [`super::restore`]), or wasn't
/// granted what one of the access's scopes asks, or the error says it needs another (a fresh token
/// for it, or one the account wasn't granted). Only scopes the manifest asks for are given or
/// allowed, whatever the error says, and the access and account are the store's.
fn more_of(
    host: &Host,
    manifest: &Manifest,
    kind: &str,
    book: &Book,
    said: &Map<String, Value>,
) -> Option<Vec<Action>> {
    let need = manifest.accounts.iter().find(|n| n.name == kind)?;
    let named = said.get("access").and_then(Value::as_str);
    // Those it has first, then those remembered of accounts signed out: a session ended by a
    // refused refresh mid-request leaves only the remembered one.
    let its = || book.accesses.iter().chain(&book.remembered).filter(|a| a.plugin == manifest.id && a.kind == kind);
    let a = its().find(|a| Some(a.id.as_str()) == named).or_else(|| its().find(|a| a.default))?;
    let with = host.account_plugin(&a.account.plugin)?;
    let t = with.account_type(kind).ok()?;
    let k = book.account(&a.account.plugin, &a.account.subject);
    let needs: Vec<&str> =
        said.get("needs").and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str).collect();
    let granted = |scope: &Scope| k.is_some_and(|k| scope.asks.iter().all(|asks| k.scopes.contains(asks)));
    let needed = |name: &String| needs.contains(&name.as_str());
    let givable = |name: &String, scope: &Scope| needed(name) && !a.scopes.contains(name) && granted(scope);
    let asked = need.scopes.iter().chain(need.optional.iter().flat_map(|o| &o.scopes));
    type Named<'a> = Vec<(&'a String, &'a Scope)>;
    let (giving, allowing): (Named, Named) = asked
        .filter_map(|name| Some((name, t.scopes.get(name)?)))
        .filter(|(name, scope)| needed(name) || a.scopes.contains(name) && !granted(scope))
        .partition(|(name, scope)| givable(name, scope));
    let titles = |of: &Named| of.iter().map(|(_, s)| s.title.as_str()).collect::<Vec<_>>().join(", ");
    let names = |of: &Named| of.iter().map(|(name, _)| name.to_string()).collect::<Vec<_>>();
    let mut actions = Vec::new();
    if !giving.is_empty() {
        let params = json!({ "plugin": manifest.id, "account": a.account, "scopes": names(&giving) });
        let label = format!("Allow {} with {}", titles(&giving), a.name);
        actions.push(Action::call("accounts.access.give", params, label));
    }
    // Signed out, signing in again is the way back, whatever it allows: it restores the access.
    let signed_out = k.is_none();
    if signed_out || !allowing.is_empty() {
        let label = match signed_out {
            true => format!("Sign in again as {}", a.name),
            false => format!("Sign in again as {}, allowing {}", a.name, titles(&allowing)),
        };
        let params = json!({
            "type": kind,
            "with": a.account.plugin,
            "account": a.account.subject,
            "for": manifest.id,
            "scopes": names(&allowing),
        });
        actions.push(Action::call("accounts.sign_in.begin", params, label));
    }
    Some(actions)
}
