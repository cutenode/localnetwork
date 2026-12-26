//! The Settings dialog (`settings`, by name in `:`): what's set here in one place, drawn over the
//! view as the help is. Sections run down its side: how the player looks, its keys, the My Settings
//! profile every drive gets (rekordbox's player settings), and each plugin with settings. Typing
//! searches them all; the arrows move, tab goes between the sections and their settings, ←→ change
//! a choice in place, and enter changes it, or opens what a row names (the Keys screen, a plugin's
//! form). Each setting is kept where it always was: the dialog is only a way to it.
//!
//! A My Settings value goes into the vault's profile (as `settings set` puts it there), which a
//! drive gets when the profile is applied to it.

use indexmap::IndexMap;
use locallibrary::Vault;
use locallibrary::settings::{Category, SCHEMA, SettingsProfile};
use loclib_plugin::{Manifest, SettingType};
use ratatui::crossterm::event::KeyEvent;
use rustc_hash::FxHashMap;
use serde_json::Value;

use super::app::{App, Level, edit_line, step_list};
use super::icons::{self, IconSet};
use super::keymap::{self, Act, dialogs};
use super::theme::{self, Tier};

/// The colour tiers, as the dialog names them: none for what the terminal says.
const TIERS: [(Option<Tier>, &str); 4] = [
    (None, "as the terminal says"),
    (Some(Tier::Truecolor), "24-bit colour"),
    (Some(Tier::Colors256), "256 colours"),
    (Some(Tier::Colors16), "16 colours"),
];

/// The icon sets, as the dialog names them: none for what suits the terminal.
const ICONS: [(Option<IconSet>, &str); 4] = [
    (None, "for this terminal"),
    (Some(IconSet::Nerd), "Nerd Font"),
    (Some(IconSet::Unicode), "Unicode"),
    (Some(IconSet::Ascii), "ASCII"),
];

/// What's told of a My Settings row.
const MY_SETTINGS: &str = "My Settings, for every drive: a drive gets it when the profile is applied to it.";
/// What's told of a My Settings row the profile leaves out.
const NOT_SET: &str =
    "Not in the profile: drives keep what they have, and this is rekordbox's default. Changing it adds it.";

/// The Settings dialog while it's open.
#[derive(Debug, Clone)]
pub struct SettingsScreen {
    /// What's typed: searching every section's settings.
    pub query: String,
    /// The section shown when nothing's typed, among [`sections`].
    pub section: usize,
    /// The row selected, among those shown.
    pub row: usize,
    /// The sections have the arrows, not their settings.
    pub on_sections: bool,
    /// The vault's My Settings profile, as last read or written.
    pub profile: SettingsProfile,
    /// Each plugin's settings as they were when the dialog opened (a plugin's form closes it).
    pub plugin_values: FxHashMap<&'static str, IndexMap<String, Value>>,
}

/// One of the dialog's sections.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Section {
    Looks,
    Keys,
    Players,
    /// A plugin with settings, by its id.
    Plugin(&'static str),
}

/// What a row does.
#[derive(Debug, Clone, PartialEq)]
pub enum Kind {
    /// One of `choices`, `at` the one it is: ←→ and enter step through them.
    Choice { choices: Vec<String>, at: usize, set: Set },
    /// Enter closes the dialog and does this.
    Run(Act),
    /// Enter opens the plugin's settings in a form.
    Form(&'static str),
}

/// Where a choice is kept.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Set {
    Colours,
    Icons,
    /// A key of [`SCHEMA`].
    MySetting(&'static str),
}

/// A row of the dialog.
#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    /// Its section, among [`sections`].
    pub section: usize,
    /// The heading it's under within its section (My Settings' groups), if any.
    pub heading: Option<&'static str>,
    pub label: String,
    /// Its value as shown; empty for a row that opens something.
    pub value: String,
    /// What's told of it under the list.
    pub about: String,
    pub kind: Kind,
}

/// The sections, in order: the plugins' last, one for each plugin with settings.
pub fn sections(plugins: &[&'static Manifest]) -> Vec<Section> {
    let with_settings = |m: &&&'static Manifest| {
        crate::plugins::host().is_ok_and(|h| h.setting_list(&m.id).is_ok_and(|l| !l.is_empty()))
    };
    let plugins = plugins.iter().filter(with_settings).map(|m| Section::Plugin(&m.id));
    [Section::Looks, Section::Keys, Section::Players].into_iter().chain(plugins).collect()
}

impl Section {
    /// Its name in the side list.
    pub fn name(self, plugins: &[&'static Manifest]) -> String {
        match self {
            Section::Looks => "Looks".into(),
            Section::Keys => "Keys".into(),
            Section::Players => "Players".into(),
            Section::Plugin(id) => {
                plugins.iter().find(|m| m.id == id).map_or_else(|| id.to_string(), |m| m.name.clone())
            }
        }
    }
}

/// What a category of My Settings is headed.
fn category(c: Category) -> &'static str {
    match c {
        Category::Player => "Player",
        Category::Display => "Display",
        Category::Mixer => "Mixer",
    }
}

/// The rows of section `i`.
fn section_rows(i: usize, section: Section, screen: &SettingsScreen, plugins: &[&'static Manifest]) -> Vec<Row> {
    let profile = &screen.profile;
    let row = |label: &str, value: String, about: &str, kind: Kind| Row {
        section: i,
        heading: None,
        label: label.into(),
        value,
        about: about.into(),
        kind,
    };
    let choice = |options: &[&str], at: usize, set: Set| Kind::Choice {
        choices: options.iter().map(|s| s.to_string()).collect(),
        at,
        set,
    };
    match section {
        Section::Looks => {
            let tiers = TIERS.map(|(_, n)| n);
            let tier = TIERS.iter().position(|(t, _)| *t == theme::chosen_tier()).unwrap_or(0);
            let sets = ICONS.map(|(_, n)| n);
            let set = ICONS.iter().position(|(s, _)| *s == icons::chosen()).unwrap_or(0);
            vec![
                row(
                    "Colours",
                    tiers[tier].into(),
                    "For a terminal that says the wrong thing of itself. LOCALLIBRARY_COLOR still wins.",
                    choice(&tiers, tier, Set::Colours),
                ),
                row("Icons", sets[set].into(), "LOCALLIBRARY_ICONS still wins.", choice(&sets, set, Set::Icons)),
            ]
        }
        Section::Keys => vec![
            row(
                "Change the keys…",
                String::new(),
                "Every action and its keys: pick one and press the new key.",
                Kind::Run(Act::Keys),
            ),
            row("All keys back to their defaults…", String::new(), "Asks first.", Kind::Run(Act::KeysReset)),
        ],
        Section::Players => {
            let mut cats = [Category::Player, Category::Display, Category::Mixer]
                .into_iter()
                .flat_map(|c| SCHEMA.iter().filter(move |d| d.category == c).map(move |d| (c, d)));
            let mut out = Vec::new();
            for (c, d) in cats.by_ref() {
                let set = profile.base.get(d.key);
                let id = set.map_or(d.default, String::as_str);
                let at = d.choices.iter().position(|ch| ch.id == id).unwrap_or(0);
                let labels: Vec<&str> = d.choices.iter().map(|ch| ch.label).collect();
                out.push(Row {
                    section: i,
                    heading: Some(category(c)),
                    label: d.label.into(),
                    value: labels[at].into(),
                    about: if set.is_some() { MY_SETTINGS } else { NOT_SET }.into(),
                    kind: choice(&labels, at, Set::MySetting(d.key)),
                });
            }
            out
        }
        Section::Plugin(id) => {
            let Ok(host) = crate::plugins::host() else { return Vec::new() };
            let listed = host.setting_list(id).unwrap_or_default();
            let none = IndexMap::new();
            let now = screen.plugin_values.get(id).unwrap_or(&none);
            let name = Section::Plugin(id).name(plugins);
            listed
                .iter()
                .map(|s| {
                    let value = told(s.kind, now.get(&s.key).or(s.default.as_ref()));
                    row(&s.title, value, &format!("{name}'s setting: enter opens its settings."), Kind::Form(id))
                })
                .collect()
        }
    }
}

/// A plugin setting's value as its row shows it: a secret only as set or not.
fn told(kind: SettingType, value: Option<&Value>) -> String {
    match (kind, value) {
        (SettingType::Secret, Some(_)) => "set".to_string(),
        (SettingType::Secret, None) => "not set".to_string(),
        (_, Some(Value::String(v))) => v.clone(),
        (_, Some(Value::Bool(b))) => if *b { "yes" } else { "no" }.to_string(),
        (_, Some(v)) => v.to_string(),
        (_, None) => String::new(),
    }
}

/// The rows shown: section `section`'s, or with something typed, every section's holding each word
/// typed in its section's name, its heading, its name, its value or what's told of it.
pub fn rows(screen: &SettingsScreen, plugins: &[&'static Manifest]) -> Vec<Row> {
    let all = sections(plugins);
    let words: Vec<String> = screen.query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        let i = screen.section.min(all.len().saturating_sub(1));
        return all.get(i).map(|s| section_rows(i, *s, screen, plugins)).unwrap_or_default();
    }
    let mut out = Vec::new();
    for (i, s) in all.iter().enumerate() {
        let name = s.name(plugins);
        for r in section_rows(i, *s, screen, plugins) {
            let text = format!("{name} {} {} {} {}", r.heading.unwrap_or(""), r.label, r.value, r.about).to_lowercase();
            if words.iter().all(|w| text.contains(w.as_str())) {
                out.push(r);
            }
        }
    }
    out
}

impl App {
    /// `settings`: the dialog, on its first section.
    pub(in crate::tui) fn open_settings(&mut self) {
        let vault = Vault::open(&self.vault_root).ok();
        let profile = vault.as_ref().and_then(|v| v.settings_profile().ok()).unwrap_or_default();
        let plugin_values = crate::plugins::host()
            .map(|host| {
                host.manifests()
                    .map(|m| (m.id.as_str(), host.settings(&m.id, vault.as_ref()).unwrap_or_default()))
                    .collect()
            })
            .unwrap_or_default();
        self.settings = Some(SettingsScreen {
            query: String::new(),
            section: 0,
            row: 0,
            on_sections: false,
            profile,
            plugin_values,
        });
    }

    /// Keys while the Settings dialog is open (see the module's docs). Esc clears what's typed,
    /// then closes it.
    pub(in crate::tui) fn on_settings_key(&mut self, key: KeyEvent) {
        let Some(mut screen) = self.settings.take() else { return };
        let plugins = super::keybinds::manifests();
        let searching = !screen.query.trim().is_empty();
        let shown = rows(&screen, &plugins);
        match keymap::dialog_act(&dialogs::SETTINGS, &key) {
            Some(Act::Escape) if !screen.query.is_empty() => {
                screen.query.clear();
                screen.row = 0;
            }
            Some(Act::Escape) => return,
            Some(Act::Focus(_)) if !searching => screen.on_sections = !screen.on_sections,
            Some(act @ (Act::Move(_) | Act::Page(_) | Act::End(_))) if screen.on_sections && !searching => {
                let n = sections(&plugins).len();
                let mut state = ratatui::widgets::ListState::default().with_selected(Some(screen.section));
                step_list(&mut state, n, act);
                screen.section = state.selected().unwrap_or(0);
                screen.row = 0;
            }
            Some(act @ (Act::Move(_) | Act::Page(_) | Act::End(_))) => {
                let mut state = ratatui::widgets::ListState::default().with_selected(Some(screen.row));
                step_list(&mut state, shown.len(), act);
                screen.row = state.selected().unwrap_or(0);
            }
            Some(Act::Change(d)) if screen.on_sections && !searching => screen.on_sections = d < 0,
            Some(Act::Change(d)) => match shown.get(screen.row) {
                Some(r @ Row { kind: Kind::Choice { .. }, .. }) => self.step_choice(&mut screen, r, d),
                _ if d < 0 && !searching => screen.on_sections = true,
                _ => {}
            },
            Some(Act::Activate) if screen.on_sections && !searching => screen.on_sections = false,
            Some(Act::Activate) => match shown.get(screen.row).map(|r| (r, &r.kind)) {
                Some((r, Kind::Choice { .. })) => self.step_choice(&mut screen, r, 1),
                Some((_, Kind::Run(act))) => return self.perform(*act, None),
                Some((_, Kind::Form(plugin))) => return self.plugin_settings(plugin),
                None => {}
            },
            _ => {
                if edit_line(&mut screen.query, key) {
                    screen.row = 0;
                    screen.on_sections = false;
                }
            }
        }
        self.settings = Some(screen);
    }

    /// Step `r`'s choice by `d` and keep it where it's kept: the looks at once, a My Settings
    /// value in the vault's profile.
    fn step_choice(&mut self, screen: &mut SettingsScreen, r: &Row, d: i8) {
        let Kind::Choice { choices, at, set } = &r.kind else { return };
        // Every choice row has at least one choice (the tiers, the icon sets, the schema's).
        let n = choices.len().max(1) as isize;
        let to = (*at as isize + isize::from(d)).rem_euclid(n) as usize;
        match set {
            Set::Colours => self.use_colours(TIERS[to].0),
            Set::Icons => self.use_icons(ICONS[to].0),
            Set::MySetting(key) => {
                let Some(def) = SCHEMA.iter().find(|d| d.key == *key) else { return };
                let choice = def.choices[to].id;
                let req = locallibrary::api::SetSettings {
                    values: [(key.to_string(), choice.to_string())].into_iter().collect(),
                    drive: None,
                };
                let set = Vault::open_or_init(&self.vault_root).and_then(|v| locallibrary::api::settings_set(&v, &req));
                match set {
                    Ok(profile) => screen.profile = profile,
                    Err(e) => self.toast(format!("{} stays as it was: {e}", def.label), Level::Error),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests;
