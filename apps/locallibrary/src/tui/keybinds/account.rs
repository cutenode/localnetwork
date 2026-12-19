//! The keys and the account, on worker threads: publishing them a moment after they change,
//! loading the account's after signing in, and reading someone's to import.

use std::time::Instant;

use locallibrary::api::{self, AfterSignIn, KeybindsFetched, OwnRecord, PlannedUnpublish};
use locallibrary::error::Reason;

use super::super::app::{App, Level, Msg};
use super::super::edits::{Modal, Prompt, PromptFor};
use super::effective::{self, Effective};
use super::manifests;

/// News from the keys' worker threads.
pub enum KeysEvent {
    /// A publish finished: why not, when it didn't, and the reason the library gave.
    Published(Result<(), (String, Option<Reason>)>),
    /// What the account had, read after signing in.
    AfterSignIn(Result<AfterSignIn, String>),
    /// Someone's keys, read to import.
    Fetched(Result<KeybindsFetched, String>),
    /// Taking the keys down, planned: what to ask.
    TakedownPlanned(Result<Box<PlannedUnpublish>, String>),
    /// The keys taken down (whether there were any), or why not.
    TakenDown(Result<bool, String>),
}

fn send(e: KeysEvent) -> Msg {
    Msg::Keys(e)
}

impl App {
    /// Publish the keys once they've settled after a change, one publish at a time: a change
    /// while one runs publishes again after it.
    pub(in crate::tui) fn publish_keys(&mut self) {
        let due = self.publishing.due.is_some_and(|at| Instant::now() >= at);
        if !due || self.publishing.running {
            return;
        }
        self.publishing.due = None;
        if !self.profile.account.signed_in() {
            return;
        }
        self.publishing.running = true;
        let root = self.vault_root.clone();
        let job = move || {
            let published = api::keybinds_publish(&root);
            send(KeysEvent::Published(published.map(|_| ()).map_err(|e| (e.to_string(), e.reason()))))
        };
        self.spawn_or(job, |e| send(KeysEvent::Published(Err((e, None)))));
    }

    /// Signed in: what the account published, against the keys here (see [`AfterSignIn`]).
    pub(in crate::tui) fn keys_after_sign_in(&mut self) {
        let root = self.vault_root.clone();
        let job = move || send(KeysEvent::AfterSignIn(api::keybinds_after_sign_in(&root).map_err(|e| e.to_string())));
        self.spawn_or(job, |e| send(KeysEvent::AfterSignIn(Err(e))));
    }

    /// `import someone's keys…`: asks for their handle.
    pub(in crate::tui) fn ask_keys_from(&mut self) {
        let purpose = PromptFor::KeysFrom;
        let label = "Import the keys of (a handle or DID)".to_string();
        self.modal = Some(Modal::Prompt(Prompt { label, text: String::new(), purpose, root: self.vault_root.clone() }));
    }

    /// Read the keys `who` published, to show what they'd change.
    pub(in crate::tui) fn fetch_keys(&mut self, who: String) {
        self.toast(format!("reading {who}'s keys…"), Level::Info);
        let root = self.vault_root.clone();
        let job = move || send(KeysEvent::Fetched(api::keybinds_fetch(&root, &who).map_err(|e| e.to_string())));
        self.spawn_or(job, |e| send(KeysEvent::Fetched(Err(e))));
    }

    /// `publish your keys`: publish them now, and after each change again, taken down or not.
    pub(in crate::tui) fn publish_keys_now(&mut self) {
        if !self.profile.account.signed_in() {
            return self.toast("sign in to publish your keys", Level::Info);
        }
        self.publishing.kept_off = false;
        self.publishing.due = Some(Instant::now());
        self.publish_keys();
    }

    /// `take down your published keys…`: plan it on a worker thread, then ask.
    pub(in crate::tui) fn plan_keys_takedown(&mut self) {
        if !self.profile.account.signed_in() {
            return self.toast("sign in to take your keys down", Level::Info);
        }
        let root = self.vault_root.clone();
        let job = move || {
            let plan = api::own_unpublish_plan(&root, OwnRecord::Keys).map(Box::new).map_err(|e| e.to_string());
            send(KeysEvent::TakedownPlanned(plan))
        };
        self.spawn_or(job, |e| send(KeysEvent::TakedownPlanned(Err(e))));
    }

    /// Ask about a planned takedown, and take the keys down on a yes.
    fn ask_keys_takedown(&mut self, plan: PlannedUnpublish) {
        let after = "changes then stay on this computer until you publish your keys";
        let lines: Vec<&str> = plan.summary.iter().chain(&plan.warnings).map(String::as_str).collect();
        let question = format!("{}. {after}?", lines.join(". "));
        let take_down = |app: &mut App| {
            let root = app.vault_root.clone();
            let job = move || {
                let taken = api::own_unpublish_apply(&root, OwnRecord::Keys);
                send(KeysEvent::TakenDown(taken.map(|t| t.deleted).map_err(|e| e.to_string())))
            };
            app.spawn_or(job, |e| send(KeysEvent::TakenDown(Err(e))));
        };
        self.modal = Some(Modal::Ask(question, Box::new(take_down)));
    }

    pub(in crate::tui) fn on_keys_event(&mut self, e: KeysEvent) {
        if let KeysEvent::AfterSignIn(Ok(found)) = &e {
            let theirs = matches!(found, AfterSignIn::Loaded(_) | AfterSignIn::Same);
            self.publishing.published = theirs || *found == AfterSignIn::NonePublished { published_here: true };
        }
        match e {
            KeysEvent::Published(result) => {
                self.publishing.running = false;
                self.publishing.published = result.is_ok();
                self.publishing.error = match result {
                    Ok(()) => None,
                    Err((_, Some(Reason::MissingScope))) if self.publishing.scope_said => Some(SIGN_IN_AGAIN.into()),
                    Err((_, Some(Reason::MissingScope))) => {
                        self.publishing.scope_said = true;
                        self.toast(SIGN_IN_AGAIN, Level::Info);
                        Some(SIGN_IN_AGAIN.into())
                    }
                    // Publishing isn't open yet: the Keys screen says so, without an error each change.
                    Err((why, Some(Reason::Unavailable))) => Some(why),
                    Err((why, _)) => {
                        self.toast(format!("your keys weren't published: {why}"), Level::Error);
                        Some(why)
                    }
                };
            }
            KeysEvent::AfterSignIn(Ok(AfterSignIn::Loaded(theirs))) => {
                effective::install(Effective::new(&theirs, &manifests()));
                self.keybinds = theirs;
                let who = self.profile.account.info.as_ref().map(|a| a.name()).unwrap_or_default();
                self.toast(format!("loaded your keys from {who}"), Level::Info);
            }
            KeysEvent::AfterSignIn(Ok(AfterSignIn::NonePublished { published_here: true })) => {
                self.toast("published your keys", Level::Info);
            }
            KeysEvent::AfterSignIn(Ok(
                AfterSignIn::NonePublished { published_here: false } | AfterSignIn::Same | AfterSignIn::Unavailable,
            )) => {}
            KeysEvent::AfterSignIn(Ok(AfterSignIn::Differs(f))) => {
                // The account's own: credited to whoever its record credits, not to itself.
                let title = format!("Your keys from {}", f.from.name());
                let credit = f.theirs.from.clone();
                self.preview_keys(title, f.theirs, credit, f.skipped.len());
            }
            KeysEvent::AfterSignIn(Err(why)) => {
                self.toast(format!("your published keys couldn't be read: {why}"), Level::Error);
            }
            KeysEvent::Fetched(Ok(f)) => {
                let title = format!("Keys from {}", f.from.name());
                self.preview_keys(title, f.theirs, Some(f.from.did), f.skipped.len());
            }
            KeysEvent::Fetched(Err(why)) => self.toast(why, Level::Error),
            KeysEvent::TakedownPlanned(Ok(plan)) => self.ask_keys_takedown(*plan),
            KeysEvent::TakedownPlanned(Err(why)) | KeysEvent::TakenDown(Err(why)) => {
                self.toast(format!("your keys weren't taken down: {why}"), Level::Error);
            }
            KeysEvent::TakenDown(Ok(deleted)) => {
                let p = &mut self.publishing;
                (p.kept_off, p.published, p.due, p.error) = (true, false, None, None);
                let said = if deleted { "took your keys down" } else { "you had no keys published" };
                self.toast(format!("{said}; they stay on this computer until you publish them"), Level::Info);
            }
        }
    }
}

/// What a session from before the player published keys has to do first.
const SIGN_IN_AGAIN: &str = "sign in again to publish your keys";
