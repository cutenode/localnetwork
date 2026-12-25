//! Accounts of a type, signed in to through the account plugins that provide it and kept once per
//! vault (see [`kept`]), for plugins to be given access to. Signing in asks the service for what
//! the type always asks for, what the account was given before and what every access to it
//! needs, and what the scopes asked for ask for; whoever signed in is then asked of the service
//! (see [`Plugin::whoami`]), and the same account signed in again through the same account plugin
//! is changed in place, keeping its refresh token when the service answers none. Signing out, or
//! the service ending its session, removes every plugin's access to it, which signing in again
//! restores as the sign-in says (see [`super::restore`]).

use std::time::{Duration, Instant};

use chrono::{DateTime, Utc};
use indexmap::{IndexMap, IndexSet};
use loclib_plugin::{AccountType, SUBJECT_PLACEHOLDER, SignIn};
use oauth2::TokenResponse;
use schemars::JsonSchema;
use serde::Serialize;

use super::access::{Access, AccountId};
use super::kept::{self, Kept};
use super::keys::Credential;
use super::restore::{AutoRestore, Restoring};
use super::{Pending, Tokens, Waiting, come_back, pasted};
use crate::callback::CallbackQuery;
use crate::error::Reason;
use crate::keychain::Storage;
use crate::plugin::Plugins;
use crate::plugin::process::{Host, Plugin};
use crate::plugin::secrets::secret;
use crate::progress::Ctx;
use crate::vault::Vault;
use crate::{Error, Result};

/// An account a vault keeps, as hosts show it: never a token.
#[derive(Debug, Clone, PartialEq, Serialize, JsonSchema)]
#[schemars(rename = "VaultAccount")]
pub struct Account {
    #[serde(rename = "type")]
    pub kind: String,
    /// The account plugin it was signed in through.
    pub plugin: String,
    /// Its id at the service.
    pub subject: String,
    /// What it's shown as.
    pub name: String,
    /// What the service gave, as it names them.
    pub scopes: Vec<String>,
    /// When its access token expires, when the service said: it's refreshed before then when it
    /// can be.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "loclib_model::timestamp::OptionalTimestamp")]
    pub expires: Option<DateTime<Utc>>,
    /// It's refreshed without signing in again.
    pub refreshes: bool,
    /// When it signs itself out, when it does: as its access token expires when it isn't
    /// refreshed, else as its refresh token runs out, when the service said. Front ends warn
    /// within [`crate::plugin::WARN_DAYS`] of it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[serde(with = "loclib_model::timestamp::OptionalTimestamp")]
    pub signs_out: Option<DateTime<Utc>>,
    /// Its tokens are kept (the keychain may have lost them).
    pub signed_in: bool,
}

impl Account {
    /// Whether, at `now`, it's signed in and signs itself out within [`crate::plugin::WARN_DAYS`].
    pub fn due_soon(&self, now: DateTime<Utc>) -> bool {
        self.signed_in && self.signs_out.is_some_and(|at| super::due_soon(at, now))
    }
}

/// The accounts a vault keeps and the accesses plugins were given to them, as hosts show them.
#[derive(Debug, Clone, Default, PartialEq, Serialize, JsonSchema)]
pub struct Accounts {
    /// Those it keeps, in the order they were first signed in, then those signed out that plugins
    /// had access to.
    pub accounts: Vec<Account>,
    pub accesses: Vec<Access>,
    /// The access plugins had to accounts before they were signed out, until it's restored or
    /// reset.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub remembered: Vec<Access>,
    /// Automatically Restore Access, for all accounts and for each with a setting of its own.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub restore_automatically: Vec<AutoRestore>,
}

/// A sign-in to an account of a type, waiting for the browser, or for the user's keys.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct AccountSignIn {
    /// Finishes it: [`Plugins::finish_account_sign_in`] or
    /// [`Plugins::finish_account_sign_in_with_url`], or with keys
    /// [`Plugins::finish_account_sign_in_with_keys`].
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    /// What the account type is called (`Mixcloud`), from its plugin's manifest.
    pub title: String,
    /// The account plugin signing in.
    pub plugin: String,
    /// Open this in the browser: the service's sign-in page, or where the user gets the keys.
    pub url: String,
    /// Where the browser comes back to, when it signs in there.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub redirect_uri: Option<String>,
    /// The keys to enter, by name, and what each is called, when it's signed in to with keys.
    #[serde(skip_serializing_if = "IndexMap::is_empty")]
    pub keys: IndexMap<String, String>,
    /// The user names the account, since its type's keys don't say who they're for: the sign-in
    /// finishes with its name besides the keys.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub named: bool,
}

/// What signing in to an account of a type did.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct AccountSignedIn {
    #[serde(flatten)]
    pub account: Account,
    /// The account it was to sign in again, when the browser signed in to another: that one is
    /// kept too, and this one as it was. The plugin it was for isn't given access to it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instead_of: Option<String>,
    /// The access it gave the plugin it was signed in for, if it was.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub access: Option<Access>,
    /// The scopes (by name) asked for that plugin that the service didn't give all they ask:
    /// those it can do without aren't in its access.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub declined: Vec<String>,
    /// The access plugins had to it before it was signed out that signing in gave back: as the
    /// sign-in said to, or Automatically Restore Access did, or the plugin it was for had.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub restored: Vec<Access>,
    /// What's still remembered of the access plugins had to it, for front ends to ask about:
    /// restoring it all, choosing from it, or resetting it (see [`Plugins::restore_access`]).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub remembered: Vec<Access>,
}

/// What signing out of an account of a type did.
#[derive(Debug, Clone, Serialize, JsonSchema)]
pub struct AccountSignedOut {
    /// The account, as it was.
    #[serde(flatten)]
    pub account: Account,
    /// The service was told to forget its tokens (it has a revocation endpoint, which answered).
    pub revoked: bool,
}

/// What a sign-in to an account of a type asks for (see [`Plugins::begin_account_sign_in`]).
pub(crate) struct Asked {
    pub(super) kind: String,
    /// The account plugin signing in.
    pub(super) with: String,
    /// The plugin it's for, the type's scopes (by name) it's given of the account as far as the
    /// service gives them, and those it needs, which it's given whatever the service gives.
    for_plugin: Option<(String, Vec<String>, Vec<String>)>,
    /// The account signed in again, by subject.
    account: Option<String>,
    /// The service's scopes.
    scopes: Vec<String>,
    /// What's done with the access plugins had to the account before it was signed out.
    restoring: Option<Restoring>,
}

/// `kept` as hosts show it.
fn listed(kept: Kept, signed_in: bool) -> Account {
    Account {
        signs_out: kept.signs_out(),
        kind: kept.kind,
        plugin: kept.plugin,
        subject: kept.subject,
        name: kept.name,
        scopes: kept.scopes,
        expires: kept.expires_at,
        refreshes: kept.refreshes,
        signed_in,
    }
}

/// The account `subject` that `with` signed in isn't kept.
pub(super) fn not_kept(with: &str, subject: &str) -> Error {
    Error::NotFound(format!("the account {subject:?} signed in through the {with} plugin"))
}

/// The account `subject` that `with` signed in, of those `vault` keeps.
pub(super) fn find(vault: &Vault, with: &str, subject: &str) -> Result<Kept> {
    kept::read(vault)?.account(with, subject).cloned().ok_or_else(|| not_kept(with, subject))
}

impl Plugin {
    /// The account type `kind`, which it provides.
    pub(super) fn account_type(&self, kind: &str) -> Result<&AccountType> {
        self.declared("account type", kind, &self.manifest.contributes.account_types, |t| &t.name)
    }

    /// The tokens kept for `kept`, with its expiry and scopes, told to
    /// [`crate::plugin::net::State::scrub`].
    fn kept_tokens(&self, vault: &Vault, kept: &Kept) -> Result<Option<Tokens>> {
        let secret = secret(self.host.options.secrets, &kept::place(vault, &kept.plugin, &kept.subject))?;
        let read = |s: String| {
            let tokens = self.read_tokens(&kept.name, &s)?;
            let (expires_at, refresh_expires_at) = (kept.expires_at, kept.refresh_expires_at);
            Ok(Tokens { expires_at, refresh_expires_at, scopes: kept.scopes.clone(), ..tokens })
        };
        secret.map(read).transpose()
    }

    /// The access token of the account `subject` it signed in to in `vault`, refreshed first when
    /// it's about to expire: one refresh at a time, whichever host on the vault asks, each reading
    /// the tokens again once it's its turn. One the service won't refresh any more is signed out.
    pub(crate) fn account_token(&self, vault: &Vault, subject: &str) -> Result<String> {
        self.token(vault, subject, None)
    }

    /// The access token of the account `subject` it signed in to in `vault` to use instead of
    /// `refused`, which its service refused: the one another host refreshed it to since, else
    /// `refused` refreshed (as [`Plugin::account_token`] refreshes), else, without a refresh
    /// token, `refused` itself. One the service won't refresh any more is signed out.
    pub(crate) fn account_token_refused(&self, vault: &Vault, subject: &str, refused: &str) -> Result<String> {
        self.token(vault, subject, Some(refused))
    }

    /// [`Plugin::account_token`], or with `refused`, [`Plugin::account_token_refused`]. An account
    /// signed in to with keys has no token, and is never signed out here.
    fn token(&self, vault: &Vault, subject: &str, refused: Option<&str>) -> Result<String> {
        let with = &self.manifest.id;
        let _one = kept::hold(vault, with, subject)?;
        let k = find(vault, with, subject)?;
        let t = self.account_type(&k.kind)?;
        if t.kind == SignIn::Keys {
            return Err(Error::Account(format!(
                "the {} account {} is signed in with keys, not a token",
                t.title, k.name
            )));
        }
        let signed_out = || {
            let why = format!("the {} account {} is signed out: sign in again", t.title, k.name);
            Error::Account(why).because(Reason::SessionEnded)
        };
        let tokens = self.kept_tokens(vault, &k)?.ok_or_else(signed_out)?;
        let stale = match refused {
            Some(refused) => tokens.access_token == refused,
            None => tokens.expiring(loclib_model::timestamp::now()),
        };
        if !stale {
            return Ok(tokens.access_token);
        }
        let storage = self.host.options.secrets;
        let Some(refresh) = tokens.refresh_token.clone() else {
            // Nothing to refresh it with: the refusal is passed on, signing it out only when the
            // service says the token is no good (see `Plugin::invalid_token`).
            return refused.map(|_| tokens.access_token).ok_or_else(signed_out);
        };
        let Some(fresh) = self.refreshed(t, refresh, tokens)? else {
            forget(vault, storage, &k)?;
            return Err(signed_out());
        };
        kept::update(vault, |book| {
            book.accounts.iter_mut().filter(|x| x.is(with, subject)).for_each(|x| x.note_tokens(&fresh));
            kept::keep(storage, vault, &k, Some(&fresh))
        })?;
        Ok(fresh.access_token)
    }

    /// Signs out of the account `subject` it signed in to in `vault` when its access token is
    /// still `refused`, which its service said is no good.
    pub(crate) fn forget_refused(&self, vault: &Vault, subject: &str, refused: &str) -> Result<()> {
        let _one = kept::hold(vault, &self.manifest.id, subject)?;
        let Some(k) = kept::read(vault)?.account(&self.manifest.id, subject).cloned() else { return Ok(()) };
        match self.kept_tokens(vault, &k)? {
            Some(tokens) if tokens.access_token == refused => forget(vault, self.host.options.secrets, &k),
            _ => Ok(()),
        }
    }

    /// The account `subject` it signed in to in `vault` wasn't given `asks` after all, as its
    /// service said.
    pub(crate) fn not_granted(&self, vault: &Vault, subject: &str, asks: &[String]) -> Result<()> {
        kept::update(vault, |book| {
            let k = book.accounts.iter_mut().filter(|k| k.is(&self.manifest.id, subject));
            k.for_each(|k| k.scopes.retain(|s| !asks.contains(s)));
            Ok(())
        })
    }
}

impl Plugins {
    /// The accounts `vault` keeps, in the order they were first signed in.
    pub fn vault_accounts(&self, vault: &Vault) -> Result<Vec<Account>> {
        let listing = |k: Kept| {
            let signed_in = secret(self.host.options.secrets, &kept::place(vault, &k.plugin, &k.subject))?.is_some();
            Ok(listed(k, signed_in))
        };
        kept::read(vault)?.accounts.into_iter().map(listing).collect()
    }

    /// The accounts `vault` keeps, as [`Plugins::vault_accounts`] lists them but without asking
    /// where their tokens are kept (the keychain, which may stop to ask): each `signed_in`, as
    /// it is unless the keychain lost its tokens.
    pub fn kept_accounts(&self, vault: &Vault) -> Result<Vec<Account>> {
        Ok(kept::read(vault)?.accounts.into_iter().map(|k| listed(k, true)).collect())
    }

    /// The accounts `vault` keeps (see [`Plugins::vault_accounts`]), then those signed out that
    /// plugins had access to, signed out, every access and what's remembered of those.
    pub fn accounts_and_accesses(&self, vault: &Vault) -> Result<Accounts> {
        let mut accounts = self.vault_accounts(vault)?;
        let kept::Book { accesses, remembered, restore_automatically, .. } = kept::read(vault)?;
        for a in accesses.iter().chain(&remembered) {
            if !accounts.iter().any(|k| k.plugin == a.account.plugin && k.subject == a.account.subject) {
                accounts.push(Account {
                    kind: a.kind.clone(),
                    plugin: a.account.plugin.clone(),
                    subject: a.account.subject.clone(),
                    name: a.name.clone(),
                    scopes: Vec::new(),
                    expires: None,
                    refreshes: false,
                    signs_out: None,
                    signed_in: false,
                });
            }
        }
        Ok(Accounts { accounts, accesses, remembered, restore_automatically })
    }

    /// The account plugins providing the account type `kind`, by id.
    pub fn providing(&self, kind: &str) -> Vec<String> {
        self.host.providing(kind)
    }

    /// The account plugin to sign in to an account of type `kind` through: `with`, or the only one
    /// providing the type.
    pub fn provider(&self, kind: &str, with: Option<&str>) -> Result<String> {
        if let Some(with) = with {
            return Ok(with.into());
        }
        match self.providing(kind).as_slice() {
            [] => Err(Error::NotFound(format!("an account plugin providing {kind} accounts"))),
            [only] => Ok(only.clone()),
            several => {
                let why = format!("several account plugins provide {kind} accounts ({}): name one", several.join(", "));
                Err(Error::invalid(why)
                    .because(Reason::MissingParam)
                    .with("param", "with")
                    .with("account_plugins", several))
            }
        }
    }

    /// Starts signing in to an account of type `kind` in `vault` through the account plugin
    /// `with`, for the plugin `for_plugin` if it's for one: the address to open in the browser,
    /// which comes back to this computer. With `account`, it signs in again as that account (the
    /// subject of one `with` signed in, or of one signed out that plugins had access to);
    /// without, the service is asked to offer another than those it signed in, when there are
    /// any; the type's own params go with either. It asks the service for what the type always
    /// asks for, what `account` was given and what every access to it needs, and what `scopes`
    /// (the type's, by name) ask for, and for a plugin, what the scopes it needs ask for: it's
    /// given access to those, and to those of `scopes` it can do without that the service gives
    /// (see [`Plugins::give_access`]). What plugins had of the account before it was signed out
    /// is restored or reset as `restoring` says, else as Automatically Restore Access does, else
    /// only the plugin it's for gets its back (see [`Plugins::restore_access`]). Finished with
    /// [`Plugins::finish_account_sign_in`] (or [`Plugins::finish_account_sign_in_with_url`], when
    /// the browser runs on another computer), within a quarter of an hour. A type signed in to
    /// with keys asks the service for nothing: the address is where the user gets the keys, and
    /// the sign-in finishes with them ([`Plugins::finish_account_sign_in_with_keys`]), listening
    /// for no browser. An account plugin its flags leave out is refused, saying why.
    #[allow(clippy::too_many_arguments)]
    pub fn begin_account_sign_in(
        &self,
        kind: &str,
        with: &str,
        for_plugin: Option<&str>,
        account: Option<&str>,
        scopes: &[String],
        restoring: Option<Restoring>,
        vault: &Vault,
    ) -> Result<AccountSignIn> {
        let for_plugin = for_plugin.map(|p| self.slot(p)).transpose()?;
        self.slot(with)?.begin_sign_in(kind, for_plugin.map(|s| &*s.plugin), account, scopes, restoring, vault)
    }

    /// Waits for the browser to come back to sign-in `id` (at most `timeout`, an hour at most),
    /// trades its code for the account's tokens, asks the service whose they are, and keeps the
    /// account. The browser is told how it went.
    pub fn finish_account_sign_in(&self, id: &str, timeout: Duration, ctx: &Ctx<'_>) -> Result<AccountSignedIn> {
        self.host.finish_sign_in(id, timeout, ctx)
    }

    /// Finishes sign-in `id` with the address the browser ended up on, pasted from another
    /// computer.
    pub fn finish_account_sign_in_with_url(&self, id: &str, url: &str) -> Result<AccountSignedIn> {
        let p = self.host.browser_pending(id)?;
        let query = pasted(&p, url)?;
        self.slot(&p.asked.with)?.signed_in(p, &query)
    }
}

impl Host {
    /// [`Plugins::finish_account_sign_in`].
    pub(super) fn finish_sign_in(&self, id: &str, timeout: Duration, ctx: &Ctx<'_>) -> Result<AccountSignedIn> {
        let p = self.browser_pending(id)?;
        let with =
            self.account_plugin(&p.asked.with).ok_or_else(|| Error::NotFound(format!("plugin {:?}", p.asked.with)))?;
        come_back(p, timeout, ctx, |p, query| with.signed_in(p, query), |s| s.account.name.clone())
    }
}

impl Plugin {
    /// [`Plugins::begin_account_sign_in`] through it, for `for_plugin` if it's for one.
    pub(super) fn begin_sign_in(
        &self,
        kind: &str,
        for_plugin: Option<&Plugin>,
        account: Option<&str>,
        scopes: &[String],
        restoring: Option<Restoring>,
        vault: &Vault,
    ) -> Result<AccountSignIn> {
        // An account plugin its flags leave out signs nobody in, as its destination sends nothing.
        self.held_back(Some(vault))?;
        let with = self.manifest.id.as_str();
        let t = self.account_type(kind)?;
        let book = kept::read(vault)?;
        let mut asking: IndexSet<String> = t.always.iter().cloned().collect();
        let mut params = t.params.clone();
        match account {
            Some(subject) => {
                let accesses: Vec<&Access> = (book.accesses.iter().chain(&book.remembered))
                    .filter(|a| a.account.plugin == with && a.account.subject == subject)
                    .collect();
                let k = book.account(with, subject);
                if k.is_none() && accesses.is_empty() {
                    return Err(not_kept(with, subject));
                }
                asking.extend(k.into_iter().flat_map(|k| k.scopes.iter().cloned()));
                let needed = accesses.iter().flat_map(|a| &a.scopes).filter_map(|name| t.scopes.get(name));
                asking.extend(needed.flat_map(|scope| scope.asks.iter().cloned()));
                params.extend(t.one_account.iter().map(|(k, v)| (k.clone(), v.replace(SUBJECT_PLACEHOLDER, subject))));
                // The keychain can be used, before the browser is sent anywhere. Only whether it
                // can, what it keeps dropped first: CodeQL follows a `?` on it into the sign-in
                // link.
                secret(self.host.options.secrets, &kept::place(vault, with, subject)).map(drop)?;
            }
            None if book.accounts.iter().any(|k| k.plugin == with) => params.extend(t.another_account.clone()),
            None => {}
        }
        let given = for_plugin.map(|p| {
            Ok::<_, Error>((p.manifest.id.clone(), p.scopes_given(kind, scopes)?, p.needs(kind)?.scopes.clone()))
        });
        let given = given.transpose()?;
        for name in scopes.iter().chain(given.iter().flat_map(|(_, given, _)| given)) {
            let scope = t.scopes.get(name);
            let scope = scope.ok_or_else(|| Error::NotFound(format!("the {kind} account type's scope {name:?}")))?;
            asking.extend(scope.asks.iter().cloned());
        }
        let scopes: Vec<String> = asking.into_iter().collect();
        let asked = Asked {
            kind: kind.into(),
            with: with.into(),
            for_plugin: given,
            account: account.map(String::from),
            scopes: scopes.clone(),
            restoring,
        };
        if t.kind == SignIn::Keys {
            let id =
                self.host.wait(Waiting::Keys { asked: Box::new(asked), vault: vault.clone(), started: Instant::now() });
            let keys = t.keys.iter().map(|(name, key)| (name.clone(), key.title.clone())).collect();
            let (url, named) = (t.keys_url.clone().unwrap_or_default(), t.whoami.is_none());
            let (kind, title, plugin) = (kind.into(), t.title.clone(), with.into());
            return Ok(AccountSignIn { id, kind, title, plugin, url, redirect_uri: None, keys, named });
        }
        let (id, url, redirect_uri) = self.begin(t, &scopes, &params, asked, vault)?;
        let (title, redirect_uri, keys) = (t.title.clone(), Some(redirect_uri), IndexMap::new());
        Ok(AccountSignIn { id, kind: kind.into(), title, plugin: with.into(), url, redirect_uri, keys, named: false })
    }

    /// The account `p` asked for, signed in through it from what the browser came back to `p`
    /// with.
    fn signed_in(&self, p: Pending, query: &CallbackQuery) -> Result<AccountSignedIn> {
        let mut asked = p.asked;
        let t = self.account_type(&asked.kind)?;
        let answer = self.traded(t, &p.client, p.verifier, query)?;
        let access_token = answer.access_token().secret();
        self.net.saw(access_token);
        let (subject, name) = self.whoami(t, &Credential::Token(access_token.clone()))?;
        let (vault, storage) = (&p.vault, self.host.options.secrets);
        let _one = kept::hold(vault, &asked.with, &subject)?;
        // Signed in again, it keeps the refresh token it had when the service answers none. One
        // that can't be read is signed in to anew.
        let had = kept::read(vault)?.account(&asked.with, &subject).cloned();
        let had = had.and_then(|k| self.kept_tokens(vault, &k).ok().flatten());
        let mut tokens = Tokens::from(&answer, had, loclib_model::timestamp::now());
        // A service that doesn't say what it gave gave what it was asked (RFC 6749 5.1).
        if answer.scopes().is_none() {
            tokens.scopes = std::mem::take(&mut asked.scopes);
        }
        self.seen(&tokens);
        self.keep(asked, vault, subject, name, |k| {
            k.note_tokens(&tokens);
            kept::keep(storage, vault, k, Some(&tokens))
        })
    }

    /// Keeps the account `subject`, shown as `name`, that `asked` signed in to in `vault`, with
    /// what `keep` keeps of its sign-in (the caller holding [`kept::hold`]): changed in place when
    /// it's kept already, what plugins had of it before restored as `asked` says (see
    /// [`kept::Book::signed_in_again`]), and the plugin it was for given access to it, with what it
    /// had.
    pub(super) fn keep(
        &self,
        asked: Asked,
        vault: &Vault,
        subject: String,
        name: String,
        keep: impl FnOnce(&mut Kept) -> Result<()>,
    ) -> Result<AccountSignedIn> {
        let t = self.account_type(&asked.kind)?;
        let instead_of = asked.account.filter(|a| *a != subject);
        // The plugin it's for is given the scopes it needs whatever the service gives (a request
        // through one not given says to sign in again), those it can do without only when
        // given, and nothing when the browser signed in to another account than asked.
        let for_plugin = asked.for_plugin.filter(|_| instead_of.is_none());
        let (account, access, declined, restored, remembered) = kept::update(vault, |book| {
            let all = &mut book.accounts;
            let i = match all.iter().position(|k| k.is(&asked.with, &subject)) {
                Some(i) => i,
                None => {
                    all.push(Kept { plugin: asked.with.clone(), subject: subject.clone(), ..Kept::default() });
                    all.len() - 1
                }
            };
            let k = &mut all[i];
            (k.kind, k.name) = (asked.kind, name);
            keep(k)?;
            let k = k.clone();
            book.renamed(&k);
            let id = AccountId::of(&k);
            let mut restored = book.signed_in_again(&id, asked.restoring);
            restored.extend(for_plugin.as_ref().and_then(|(plugin, _, _)| book.restore_one(&id, plugin)));
            let remembered: Vec<Access> = book.remembered.iter().filter(|a| a.account == id).cloned().collect();
            let Some((plugin, scopes, needs)) = &for_plugin else {
                return Ok((listed(k, true), None, Vec::new(), restored, remembered));
            };
            let is_granted =
                |name: &String| t.scopes.get(name).is_some_and(|s| s.asks.iter().all(|a| k.scopes.contains(a)));
            let declined: Vec<String> = scopes.iter().filter(|s| !is_granted(s)).cloned().collect();
            let given: Vec<String> =
                scopes.iter().filter(|s| needs.contains(s) || !declined.contains(s)).cloned().collect();
            let access = book.give(plugin, &k, &given, &declined);
            Ok((listed(k, true), Some(access), declined, restored, remembered))
        })?;
        Ok(AccountSignedIn { account, instead_of, access, declined, restored, remembered })
    }
}

impl Plugins {
    /// The access token of the account `subject` that `with` signed in to in `vault`, as a
    /// plugin's request gets it (see [`Plugin::account_token`]).
    pub(crate) fn account_token(&self, vault: &Vault, with: &str, subject: &str) -> Result<String> {
        self.slot(with)?.account_token(vault, subject)
    }

    /// Signs out of the account `subject` that `with` signed in to in `vault`: it's forgotten here,
    /// and its tokens are revoked at the service when its type has a revocation endpoint (as far
    /// as it answers: they're forgotten here all the same). An account signed in to with keys has
    /// nothing to revoke: they're forgotten. Every plugin's access to it is removed, and
    /// remembered until signing in again restores it, as the service ending its session does.
    pub fn sign_out_account(&self, with: &str, subject: &str, vault: &Vault) -> Result<AccountSignedOut> {
        let slot = self.slot(with)?;
        let _one = kept::hold(vault, with, subject)?;
        let k = find(vault, with, subject)?;
        let t = slot.account_type(&k.kind)?;
        let storage = self.host.options.secrets;
        let kept_secret = secret(storage, &kept::place(vault, with, subject))?;
        // One that can't be read is forgotten all the same, with nothing to revoke it with.
        let tokens = kept_secret.as_deref().filter(|_| t.kind == SignIn::Oauth);
        let tokens = tokens.and_then(|s| slot.read_tokens(&k.name, s).ok());
        let revoked = tokens.is_some_and(|tokens| slot.revoke(t, &tokens));
        forget(vault, storage, &k)?;
        Ok(AccountSignedOut { account: listed(k, kept_secret.is_some()), revoked })
    }
}

/// Forgets `kept` and its tokens, removing every plugin's access to it and remembering it (see
/// [`kept::Book::remember`]): signing out, and the service ending its session.
fn forget(vault: &Vault, storage: Storage, kept: &Kept) -> Result<()> {
    kept::update(vault, |book| {
        book.remember(&AccountId::of(kept));
        book.accounts.retain(|k| !k.is(&kept.plugin, &kept.subject));
        kept::keep(storage, vault, kept, None)
    })
}
