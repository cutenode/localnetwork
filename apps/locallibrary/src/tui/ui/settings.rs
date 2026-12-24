//! The Settings dialog (`settings`, by name in `:`): over the view, as wide as the help, its search
//! on the first line and its keys on the bottom border. The sections run down the left, beside the
//! settings of the one selected; under the list, what's told of the setting selected. Narrower than
//! [`SIDE_BY_SIDE`], the section is one line over the list instead. Each value starts at the same
//! column, so the ‹ › round the choice selected doesn't move it.

use ratatui::buffer::Buffer;
use ratatui::layout::{Constraint, Layout, Rect};
use ratatui::text::{Line, Span};
use ratatui::widgets::{Block, Borders, Clear, Padding, Paragraph, Widget};
use unicode_width::UnicodeWidthStr;

use crate::tui::app::App;
use crate::tui::keybinds::manifests;
use crate::tui::keymap::{self, Act, dialogs};
use crate::tui::settings::{Kind, Row, Section, rows, sections};
use crate::tui::theme::{self, bold, dim, faint, text};

use super::*;

/// As wide as the help.
const WIDE: u16 = 96;
/// From this wide inside, the sections run down the side.
const SIDE_BY_SIDE: u16 = 60;
/// The side list's columns, its rule included.
const SIDE: u16 = 24;
/// The most columns the settings' names take before their values: as wide as the longest shown,
/// up to this or half the list.
const LABEL: usize = 28;
/// The rows what's told of the setting selected takes, its rule included.
const TOLD: u16 = 3;

/// The Settings dialog as it is now.
pub(in crate::tui) struct SettingsDialog {
    query: String,
    sections: Vec<(String, bool, bool)>,
    section: usize,
    rows: Vec<Row>,
    /// The row selected, among `rows`; none when nothing's left of them.
    row: Option<usize>,
    on_sections: bool,
}

impl SettingsDialog {
    /// The dialog, when it's open.
    pub(in crate::tui) fn of(app: &App) -> Option<SettingsDialog> {
        let screen = app.settings.as_ref()?;
        let plugins = manifests();
        let rows = rows(screen, &plugins);
        let row = (!rows.is_empty()).then(|| screen.row.min(rows.len() - 1));
        let searching = !screen.query.trim().is_empty();
        let all = sections(&plugins);
        // Each section's name, whether it's a plugin's, and whether it has a row shown.
        let sections = (all.iter().enumerate())
            .map(|(i, s)| {
                let found = !searching || rows.iter().any(|r| r.section == i);
                (s.name(&plugins), matches!(s, Section::Plugin(_)), found)
            })
            .collect();
        Some(SettingsDialog {
            query: screen.query.clone(),
            sections,
            section: screen.section.min(all.len().saturating_sub(1)),
            rows,
            row,
            on_sections: screen.on_sections && !searching,
        })
    }

    fn searching(&self) -> bool {
        !self.query.trim().is_empty()
    }

    fn selected(&self) -> Option<&Row> {
        self.row.map(|i| &self.rows[i])
    }

    /// What the bottom border says: what enter and esc do now, ←→ only on a choice, and tab only
    /// while nothing's typed.
    fn hints(&self) -> Line<'static> {
        let choice = !self.on_sections && matches!(self.selected().map(|r| &r.kind), Some(Kind::Choice { .. }));
        let shown = |a: &Act| match a {
            Act::Change(_) => choice,
            Act::Focus(_) => !self.searching(),
            Act::Activate => self.on_sections || self.row.is_some(),
            _ => true,
        };
        let hints: Vec<_> = keymap::dialog_hints(&dialogs::SETTINGS).into_iter().filter(|h| shown(&h.act)).collect();
        let enter = match (self.on_sections, self.selected().map(|r| &r.kind)) {
            (true, _) => "settings",
            (false, Some(Kind::Choice { .. })) => "change",
            _ => "open",
        };
        let esc = if self.query.is_empty() { "close" } else { "clear" };
        let tab = if self.on_sections { "settings" } else { "sections" };
        hint_bar(&hints, &[(Act::Activate, enter), (Act::Escape, esc), (Act::Focus(false), tab)])
    }

    /// The side list's lines, the plugins' under a heading of their own, and which of them is the
    /// section selected.
    fn side(&self, width: usize) -> (Vec<Line<'static>>, usize) {
        let mut lines = Vec::new();
        let mut headed = false;
        let mut at = 0;
        for (i, (name, plugin, found)) in self.sections.iter().enumerate() {
            if *plugin && !headed {
                headed = true;
                lines.push(Line::raw(""));
                lines.push(Line::styled(clip(" Plugins", width), faint()));
            }
            let indent = if *plugin { "   " } else { " " };
            let style = if *found { text() } else { faint() };
            let mut line = Line::styled(clip(&format!("{indent}{name}"), width), style);
            if i == self.section {
                at = lines.len();
            }
            if i == self.section && !self.searching() {
                line.style = if self.on_sections { theme::selected() } else { theme::unfocused() };
                line = Line::from(fill(line.spans, width)).style(line.style);
            }
            lines.push(line);
        }
        (lines, at)
    }

    /// The list's lines, under their headings (the sections' while searching), and which of them
    /// is the row selected.
    fn list(&self, width: usize) -> (Vec<Line<'static>>, usize) {
        let longest = self.rows.iter().map(|r| r.label.width()).max().unwrap_or(0);
        let label_w = longest.min(LABEL).min(width / 2);
        let mut lines = Vec::new();
        let mut selected = 0;
        let mut heading: Option<String> = None;
        for (i, r) in self.rows.iter().enumerate() {
            let head = if self.searching() {
                let s = &self.sections[r.section].0;
                Some(r.heading.map_or_else(|| s.clone(), |h| format!("{s} · {h}")))
            } else {
                r.heading.map(str::to_string)
            };
            if head.is_some() && head != heading {
                if !lines.is_empty() {
                    lines.push(Line::raw(""));
                }
                lines.push(Line::styled(
                    clip(&format!(" {}", head.clone().unwrap_or_default()), width),
                    bold(theme::current().info),
                ));
            }
            heading = head;
            let picked = Some(i) == self.row;
            let changing = picked && !self.on_sections && matches!(r.kind, Kind::Choice { .. });
            let label = clip(&r.label, label_w);
            let pad = " ".repeat(label_w.saturating_sub(label.width()) + 2);
            let mut spans = vec![Span::raw(" "), Span::raw(label), Span::raw(pad)];
            spans.push(Span::styled(if changing { "‹ " } else { "  " }, theme::key()));
            let room = width.saturating_sub(label_w + 6 + if changing { 2 } else { 0 });
            spans.push(Span::styled(clip(&r.value, room), if picked { text() } else { dim() }));
            if changing {
                spans.push(Span::styled(" ›", theme::key()));
            }
            let mut line = Line::from(fill(spans, width));
            if picked {
                selected = lines.len();
                line.style = if self.on_sections { theme::unfocused() } else { theme::selected() };
            }
            lines.push(line);
        }
        if self.rows.is_empty() {
            lines.push(Line::styled(clip(" No setting has those words.", width), dim()));
        }
        (lines, selected)
    }
}

/// `spans` padded with spaces to `width`, so a selected row's colour runs to its end.
fn fill(mut spans: Vec<Span<'static>>, width: usize) -> Vec<Span<'static>> {
    let used: usize = spans.iter().map(Span::width).sum();
    spans.push(Span::raw(" ".repeat(width.saturating_sub(used))));
    spans
}

impl Widget for &SettingsDialog {
    fn render(self, area: Rect, buf: &mut Buffer) {
        let r = popup(area, WIDE.min(area.width), area.height.saturating_sub(2).max(area.height.min(8)), None);
        let b = block(title("Settings", true), true)
            .title_bottom(self.hints().right_aligned())
            .padding(Padding::horizontal(1));
        let inner = b.inner(r);
        Clear.render(r, buf);
        b.render(r, buf);
        let [input, _, body] =
            Layout::vertical([Constraint::Length(1), Constraint::Length(1), Constraint::Min(0)]).areas(inner);
        let label = vec![Span::styled("› ", theme::key())];
        let after = if self.query.is_empty() { vec![Span::styled(" type to search", faint())] } else { Vec::new() };
        Paragraph::new(input_line(label, &self.query, after, input.width)).render(input, buf);

        let [body, told] = Layout::vertical([Constraint::Min(0), Constraint::Length(TOLD)]).areas(body);
        let list = if body.width >= SIDE_BY_SIDE {
            let [side, list] = Layout::horizontal([Constraint::Length(SIDE), Constraint::Min(0)]).areas(body);
            let side_w = side.width.saturating_sub(1);
            let (lines, at) = self.side(side_w as usize);
            let top = at.saturating_sub(side.height.saturating_sub(1) as usize);
            let shown: Vec<_> = lines.into_iter().skip(top).take(side.height as usize).collect();
            Paragraph::new(shown).render(Rect { width: side_w, ..side }, buf);
            let ruled = Block::new().borders(Borders::LEFT).border_style(faint()).padding(Padding::left(1));
            let inside = ruled.inner(list);
            ruled.render(list, buf);
            inside
        } else {
            let [line, list] = Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(body);
            let name = if self.searching() {
                format!("{} found", self.rows.len())
            } else {
                self.sections.get(self.section).map_or_else(String::new, |s| format!("‹ {} ›", s.0))
            };
            let style = if self.on_sections { theme::selected() } else { bold(theme::current().text) };
            Paragraph::new(Line::styled(clip(&name, line.width as usize), style)).render(line, buf);
            list
        };
        let (lines, selected) = self.list(list.width as usize);
        let top = selected.saturating_sub(list.height.saturating_sub(1) as usize);
        let shown: Vec<_> = lines.into_iter().skip(top).take(list.height as usize).collect();
        Paragraph::new(shown).render(list, buf);

        let about = self.selected().map_or("Type less to see more settings.", |r| r.about.as_str());
        let ruled = Block::new().borders(Borders::TOP).border_style(faint());
        let inside = ruled.inner(told);
        ruled.render(told, buf);
        let wrapped: Vec<Line> = wrap_text(about, inside.width as usize)
            .into_iter()
            .take(inside.height as usize)
            .map(|l| Line::styled(l, dim()))
            .collect();
        Paragraph::new(wrapped).render(inside, buf);
    }
}

#[cfg(test)]
mod tests;
