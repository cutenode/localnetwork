//! The player models a library's drives are played on, from the player: every model locallibrary
//! knows in a list, those remembered for the library marked, and the ones marked remembered in the
//! store for it, as `locallibrary players set --library` does. Checks use them from then on.

use locallibrary::Store;
use locallibrary::api::{self, ClearPlayers, SetPlayers};
use locallibrary::equipment::{Kind, Model};
use uuid::Uuid;

use super::app::{App, Level};
use super::drives::DriveRow;
use super::edits::Modal;
use super::palette::{Item, Picker, Then};

/// What the list says beside a model.
fn kind(m: &Model) -> &'static str {
    match m.kind {
        Kind::Player => "player",
        Kind::AllInOne => "all-in-one",
        Kind::Mixer => "mixer",
    }
}

impl App {
    /// `players`: pick the models the library is played on (the selected library in the Drives
    /// view, else the library of the drive the keys act on), those remembered for it marked.
    pub(super) fn players(&mut self) {
        let library = match (self.header(), self.action_drive()) {
            (Some(DriveRow::Library(id)), _) => Ok(id),
            (Some(_), _) => Err("select a library, or one of its drives".to_string()),
            (None, None) => Err("no drive: plug one in, or open one in the library".to_string()),
            (None, Some(root)) => (self.drives.iter().find(|d| d.root == root).and_then(|d| self.library_id(d)))
                .ok_or_else(|| {
                    format!("{} isn't in the store yet: save a snapshot of it first", self.drive_label(&root))
                }),
        };
        let id = match library {
            Ok(id) => id,
            Err(why) => return self.toast(why, Level::Info),
        };
        let name = self.library_names.get(&id).cloned().unwrap_or_default();
        let store_root = self.store_root.clone();
        self.task("Reading the player models".into(), move |_| {
            let store = Store::open(&store_root)?;
            let r = api::players_show(&store)?;
            // Those a check uses: the library's own, or else every library's.
            let remembered = r.libraries.into_iter().find(|l| l.id == id).map_or(r.default, |l| l.models);
            Ok(Box::new(move |app: &mut App| app.pick_players(id, name, &remembered)))
        });
    }

    /// The list of every model, `remembered` marked.
    fn pick_players(&mut self, library: Uuid, name: String, remembered: &[String]) {
        let models = api::player_models();
        let items = models.iter().map(|m| Item::new(m.name, kind(m))).collect();
        let mut p = Picker::new("Which players will you play on?", items, Then::Players { library, name });
        p.marks = Some(models.iter().map(|m| remembered.iter().any(|r| r == m.name)).collect());
        self.modal = Some(Modal::Pick(p));
    }

    /// Remember the models `marked` (one per [`api::player_models`]) for `library`, called `name`;
    /// none marked forgets its own.
    pub(super) fn remember_players(&mut self, library: Uuid, name: String, marked: &[bool]) {
        let models: Vec<String> =
            (api::player_models().iter().zip(marked)).filter(|(_, m)| **m).map(|(m, _)| m.name.to_string()).collect();
        let store_root = self.store_root.clone();
        self.task("Remembering the player models".into(), move |ctx| {
            let store = Store::open(&store_root)?;
            let library = Some(library.to_string());
            let planned = match models.is_empty() {
                true => api::players_clear_plan(Some(&store), &ClearPlayers { library })?,
                false => api::players_set_plan(Some(&store), &SetPlayers { models: models.clone(), library })?,
            };
            if !planned.noop {
                planned.apply(Some(&store), ctx)?;
            }
            let said = match models.is_empty() {
                true => format!("no player models for {name}'s drives: check warns where a player can't read one"),
                false => format!("{} for {name}'s drives: check uses them from now on", models.join(", ")),
            };
            Ok(Box::new(move |app: &mut App| app.toast(said, Level::Info)))
        });
    }
}

#[cfg(test)]
mod tests;
