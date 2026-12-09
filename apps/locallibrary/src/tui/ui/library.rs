//! The Library view: the drive list, the playlists, the tracks, a track's details and the queue.

use locallibrary::fields::FieldValue;
use locallibrary::query::{FieldName, SortField, SortKey};
use locallibrary::{DeviceInfo, Track};
use loclib_plugin::{FieldDisplay, FieldFormat};
use ratatui::Frame;
use ratatui::layout::{Alignment, Constraint, Flex, Layout, Margin, Rect};
use ratatui::style::{Modifier, Style};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{
    Cell, HighlightSpacing, List, ListItem, ListState, Paragraph, Row, Scrollbar, ScrollbarOrientation, ScrollbarState,
    Table, TableState, Wrap,
};

use crate::output::{bytes, clock};
use crate::tui::app::{App, COLLECTION_NAME, Focus};
use crate::tui::browse::{Category, NodeId, credits_in, sort_label, stars};
use crate::tui::crate_list::Row as QueueRow;
use crate::tui::icons;
use crate::tui::keymap::{self, Act};
use crate::tui::keys::{Camelot, Notation, Relation};
use crate::tui::theme::{self, bold, dim, faint, fg, text};

use super::*;

/// From this wide, the tracks have room for how far they are from the master's tempo.
const ROOM_FOR_GAP: u16 = 70;

/// The rows of panes one above the other: `open` has the room, and the rest a title row each.
pub(super) fn accordion<T: PartialEq>(panes: &[T], open: T) -> Vec<Constraint> {
    panes.iter().map(|p| if *p == open { Constraint::Min(0) } else { Constraint::Length(1) }).collect()
}

/// The sidebar (drives and the Browse menu), the track list, and the details and crate panels when
/// they're open: beside the list on wide terminals, in place of the sidebar on narrow ones
/// (the sidebar comes back while it has focus). With less room see [`Density`]: panes stacked in
/// a column collapse, and at the last only one pane has the room.
pub(super) fn draw_library(f: &mut Frame, app: &mut App, area: Rect) {
    let density = app.areas.density;
    let details = app.show_details && (density.shows_details() || app.focus == Focus::Details);
    let side_on = details || app.show_crate;
    let open = if app.picking.is_some() { Focus::Playlists } else { app.focus };
    if density == Density::Compact {
        let mut panes = vec![Focus::Drives, Focus::Playlists, Focus::Tracks];
        panes.extend(app.show_crate.then_some(Focus::Crate));
        panes.extend(details.then_some(Focus::Details));
        let open = if panes.contains(&open) { open } else { Focus::Tracks };
        for (pane, r) in panes.iter().zip(Layout::vertical(accordion(&panes, open)).split(area).iter()) {
            draw_pane(f, app, *pane, *r);
        }
        return;
    }
    let in_sidebar = matches!(open, Focus::Drives | Focus::Playlists);
    let sidebar_w = (area.width / 4).clamp(24, 38);
    let (sidebar, tracks, side) = if side_on && area.width >= 100 {
        let [a, b, c] = Layout::horizontal([
            Constraint::Length((area.width / 5).clamp(24, 34)),
            Constraint::Min(0),
            Constraint::Length((area.width / 4).clamp(34, 50)),
        ])
        .areas(area);
        (Some(a), b, Some(c))
    } else if side_on && !in_sidebar {
        let side_w = (area.width * 2 / 5).clamp(30, 44).min(area.width / 2);
        let [b, c] = Layout::horizontal([Constraint::Min(0), Constraint::Length(side_w)]).areas(area);
        (None, b, Some(c))
    } else {
        let [a, b] = Layout::horizontal([Constraint::Length(sidebar_w), Constraint::Min(0)]).areas(area);
        (Some(a), b, None)
    };
    if let Some(side) = sidebar {
        let [drives, playlists] = if density == Density::Full {
            let drives_h = (app.drives.len() as u16 + 2).clamp(3, (side.height / 3).max(3));
            Layout::vertical([Constraint::Length(drives_h), Constraint::Min(0)]).areas(side)
        } else {
            let open = if in_sidebar { open } else { Focus::Playlists };
            Layout::vertical(accordion(&[Focus::Drives, Focus::Playlists], open)).areas(side)
        };
        draw_pane(f, app, Focus::Drives, drives);
        draw_pane(f, app, Focus::Playlists, playlists);
    }
    draw_pane(f, app, Focus::Tracks, tracks);
    if let Some(side) = side {
        match (app.show_crate, details) {
            (true, true) => {
                let [c, d] = if density == Density::Full {
                    Layout::vertical([Constraint::Percentage(40), Constraint::Percentage(60)]).areas(side)
                } else {
                    let open = if open == Focus::Crate { open } else { Focus::Details };
                    Layout::vertical(accordion(&[Focus::Crate, Focus::Details], open)).areas(side)
                };
                draw_pane(f, app, Focus::Crate, c);
                draw_pane(f, app, Focus::Details, d);
            }
            (true, false) => draw_pane(f, app, Focus::Crate, side),
            _ => draw_pane(f, app, Focus::Details, side),
        }
    }
}

/// A pane of the view, there for clicks.
fn draw_pane(f: &mut Frame, app: &mut App, pane: Focus, area: Rect) {
    match pane {
        Focus::Drives => {
            app.areas.drives = area;
            draw_drive_list(f, app, area);
        }
        Focus::Playlists => {
            app.areas.playlists = area;
            draw_playlists(f, app, area);
        }
        Focus::Tracks => {
            app.areas.tracks = area;
            draw_tracks(f, app, area);
        }
        Focus::Details => {
            app.areas.details = area;
            draw_track_details(f, app, area);
        }
        Focus::Crate => {
            app.areas.crate_panel = area;
            draw_crate(f, app, area);
        }
    }
}

fn draw_drive_list(f: &mut Frame, app: &mut App, area: Rect) {
    let focused = app.focus == Focus::Drives;
    let loaded_root = app.loaded.as_ref().map(|l| l.root().to_path_buf());
    let inner_w = area.width.saturating_sub(3);
    // rekordbox's collection first, when it's on this computer: then the pane holds sources.
    let collection = app.collection_db.is_some();
    let title = if collection { "Sources" } else { "Drives" };
    let open = app.loaded.as_ref().filter(|l| l.is_collection());
    let mut items: Vec<ListItem> = Vec::new();
    if collection {
        items.push(ListItem::new(collection_line(open.map(|l| l.library.tracks.len()), open.is_some(), inner_w)));
    }
    items.extend(app.drives.iter().map(|d| {
        let open = loaded_root.as_deref() == Some(d.root.as_path());
        ListItem::new(match app.collection_copies.get(&d.root) {
            Some(at) => copy_line(d, *at, open, inner_w),
            None => drive_line(d, open, "", inner_w),
        })
    }));
    if area.height <= 1 {
        return title_row(f, pane_title(title, focused), focused, area);
    }
    let list = drive_list(items, title, focused, app.scanning() && !collection);
    let rows = app.source_rows();
    let mut state = ListState::default().with_offset(app.source_offset).with_selected(app.source_row());
    state.fit(area.height.saturating_sub(2) as usize, rows);
    f.render_stateful_widget(list, area, &mut state);
    app.source_offset = state.offset();
}

/// rekordbox's collection in the sources: open like a drive (pink), else hollow until read, with
/// its track count once it is.
fn collection_line(tracks: Option<usize>, open: bool, width: u16) -> Line<'static> {
    let dot = if open {
        Span::styled(icons::DOT.spaced(), bold(theme::current().accent))
    } else {
        Span::styled(icons::DOT.spaced(), fg(theme::current().good))
    };
    let name_style = if open { bold(theme::current().text) } else { text() };
    let left = vec![dot, Span::styled(COLLECTION_NAME, name_style)];
    let right = match tracks {
        Some(n) => vec![Span::styled(compact(n), dim())],
        None => vec![Span::styled("this computer", faint())],
    };
    spread(left, right, width)
}

/// A drive holding a copy of the collection, made `at`: said so in place of its track count, so
/// it isn't taken for the collection as it is now.
fn copy_line(d: &DeviceInfo, at: chrono::DateTime<chrono::Utc>, open: bool, width: u16) -> Line<'static> {
    let note = format!("copy, {}", at.with_timezone(&chrono::Local).format("%b %-d"));
    spread(drive_name_spans(d, open, ""), vec![Span::styled(note, faint())], width)
}

/// A drive in a list: a dot (pink: open, green: has an export, hollow: blank), its name and its
/// track count, after `indent`.
pub(super) fn drive_line(d: &DeviceInfo, open: bool, indent: &str, width: u16) -> Line<'static> {
    let right = match &d.summary {
        Some(s) => vec![Span::styled(compact(s.tracks), dim())],
        None => vec![Span::styled("blank", faint())],
    };
    spread(drive_name_spans(d, open, indent), right, width)
}

/// A drive's dot and name in a list, after `indent`.
fn drive_name_spans(d: &DeviceInfo, open: bool, indent: &str) -> Vec<Span<'static>> {
    let dot = if !d.has_export {
        Span::styled(icons::RING.spaced(), faint())
    } else if open {
        Span::styled(icons::DOT.spaced(), bold(theme::current().accent))
    } else {
        Span::styled(icons::DOT.spaced(), fg(theme::current().good))
    };
    let name_style = if open { bold(theme::current().text) } else { text() };
    vec![Span::raw(indent.to_string()), dot, Span::styled(drive_name(d), name_style)]
}

/// The drive lists' frame, and what they say with no drive.
pub(super) fn drive_list(items: Vec<ListItem<'static>>, title: &str, focused: bool, scanning: bool) -> List<'static> {
    let list = if items.is_empty() && !scanning {
        List::new([ListItem::new(Line::styled("no rekordbox drives", dim()))])
    } else {
        List::new(items)
    };
    list.block(block(pane_title(title, focused), focused))
        .highlight_style(if focused { theme::selected() } else { theme::unfocused() })
        .highlight_symbol(Span::styled(icons::SELECTED.get(), fg(theme::current().accent)))
}

/// Keep `sel` in a window of `page` rows starting at `offset`; returns the new offset.
pub(in crate::tui) fn scroll_window(offset: usize, sel: Option<usize>, page: usize, len: usize) -> usize {
    let mut offset = offset;
    if let Some(s) = sel {
        if s < offset {
            offset = s;
        } else if s >= offset + page {
            offset = s + 1 - page.max(1);
        }
    }
    offset.min(len.saturating_sub(page))
}

/// A list or table kept to [`scroll_window`] before it's drawn: drawn smaller, then larger, it
/// comes back up once its rows fit again (ratatui's own scrolling only ever follows the
/// selection, so rows stayed hidden above empty space).
pub(in crate::tui) trait Scrolled {
    /// Scroll for a window of `page` rows of `len`.
    fn fit(&mut self, page: usize, len: usize);
}

impl Scrolled for ListState {
    fn fit(&mut self, page: usize, len: usize) {
        *self.offset_mut() = scroll_window(self.offset(), self.selected(), page, len);
    }
}

impl Scrolled for TableState {
    fn fit(&mut self, page: usize, len: usize) {
        *self.offset_mut() = scroll_window(self.offset(), self.selected(), page, len);
    }
}

fn draw_playlists(f: &mut Frame, app: &mut App, area: Rect) {
    let picking = app.picking.is_some();
    let focused = app.focus == Focus::Playlists;
    let inner_w = area.width.saturating_sub(3);
    let heading = match &app.loaded {
        _ if picking => Line::from(vec![
            Span::raw(" "),
            Span::styled("Pick a playlist", bold(theme::current().warning)),
            Span::raw(" "),
        ]),
        Some(l) => {
            // Where the sidebar is, from its menu (Browse › Artist, Browse › Playlists › Sets),
            // the end kept when it's long, and how many it lists there (or that it's unplugged).
            let mut spans = pane_start(focused);
            let (title, tail) = if l.stale {
                (bold(theme::current().dim), Span::styled(" unplugged ", bold(theme::current().critical)))
            } else {
                let count = (l.level != NodeId::Browse).then(|| format!(" {} ", compact(l.tree.len())));
                (title_style(focused), Span::styled(count.unwrap_or_else(|| " ".into()), faint()))
            };
            let room =
                (area.width as usize).saturating_sub(3 + spans.iter().map(Span::width).sum::<usize>() + tail.width());
            spans.push(Span::styled(clip_start(&l.sidebar_title(), room), title));
            spans.push(tail);
            Line::from(spans)
        }
        None => pane_title("Browse", focused),
    };
    if area.height <= 1 {
        return title_row(f, heading, focused, area);
    }
    let mut b = block(heading, focused || picking);
    if picking {
        b = b.border_style(fg(theme::current().warning));
    }
    let Some(l) = &app.loaded else {
        let said = if app.scanning() { "" } else { "no drive open" };
        f.render_widget(Paragraph::new(Line::styled(said, dim())).block(b), area);
        return;
    };
    if l.tree.is_empty() {
        // A category that came up empty (My Tags not read yet, a reload): the way back.
        f.render_widget(Paragraph::new(Line::styled("nothing here (esc goes back)", dim())).block(b), area);
        return;
    }
    // Only the rows on screen: an open category can hold thousands of values.
    let page = area.height.saturating_sub(2) as usize;
    let len = l.tree.len();
    let sel = app.playlist_state.selected();
    let offset = scroll_window(app.playlist_state.offset(), sel, page, len);
    *app.playlist_state.offset_mut() = offset;
    let items: Vec<ListItem> = l.tree[offset..(offset + page).min(len)]
        .iter()
        .map(|n| {
            let virtual_folder = matches!(n.id, NodeId::Playlists | NodeId::Category(_));
            let (icon, icon_style) = match (&n.id, n.folder) {
                (NodeId::All, _) => (icons::MUSIC.spaced(), fg(theme::current().accent)),
                (_, true) => (
                    icons::CLOSED.spaced(),
                    fg(if virtual_folder { theme::current().secondary } else { theme::current().info }),
                ),
                // A category's values are its rows, with nothing to tell apart.
                (NodeId::Group(..), false) => ("", faint()),
                _ => (icons::BULLET.spaced(), faint()),
            };
            let current = !n.folder && n.id == l.node;
            let marked = match &n.id {
                NodeId::Playlist(id) => !app.list_marks.is_empty() && app.list_marks.contains(&l.playlist_path(*id)),
                _ => false,
            };
            let name_style = if current {
                bold(theme::current().accent)
            } else if virtual_folder {
                bold(theme::current().secondary)
            } else if n.folder {
                bold(theme::current().text)
            } else {
                text()
            };
            let (icon, icon_style) =
                if marked { (icons::CHECK.spaced(), bold(theme::current().accent)) } else { (icon, icon_style) };
            // A long name ("Ahadadream & Sam Interface") is cut short so its count still shows.
            let count = n.count.map(compact).unwrap_or_default();
            let room = (inner_w as usize).saturating_sub(Span::raw(icon).width() + count.len() + 1);
            let left = vec![Span::styled(icon, icon_style), Span::styled(clip(&n.name, room), name_style)];
            let right = vec![Span::styled(count, faint())];
            ListItem::new(spread(left, right, inner_w))
        })
        .collect();
    let list = List::new(items)
        .block(b)
        .highlight_style(if focused { theme::selected() } else { theme::unfocused() })
        .highlight_symbol(Span::styled(icons::SELECTED.get(), fg(theme::current().accent)));
    let mut window = ListState::default().with_selected(sel.map(|s| s.saturating_sub(offset)));
    f.render_stateful_widget(list, area, &mut window);
}

/// `s` cut to `room` columns from its start, so its end shows: `… › Sets › 2026`.
fn clip_start(s: &str, room: usize) -> String {
    use unicode_width::UnicodeWidthStr;
    if s.width() <= room {
        return s.to_string();
    }
    let mut out: Vec<char> = Vec::new();
    let mut w = 1;
    for c in s.chars().rev() {
        let cw = unicode_width::UnicodeWidthChar::width(c).unwrap_or(0);
        if w + cw > room {
            break;
        }
        w += cw;
        out.push(c);
    }
    std::iter::once('…').chain(out.into_iter().rev()).collect()
}

/// `text` in `style`, with where it credits `name` (see [`credits_in`]) in `lit`. Borrowed, as a
/// row's cells are drawn every frame.
fn lit_up<'a>(text: &'a str, name: Option<&str>, style: Style, lit: Style) -> Cell<'a> {
    let found = name.map(|n| credits_in(text, n)).unwrap_or_default();
    if found.is_empty() {
        return Cell::from(Span::styled(text, style));
    }
    let mut spans = Vec::with_capacity(found.len() * 2 + 1);
    let mut at = 0;
    for r in found {
        if r.start > at {
            spans.push(Span::styled(&text[at..r.start], style));
        }
        spans.push(Span::styled(&text[r.clone()], lit));
        at = r.end;
    }
    if at < text.len() {
        spans.push(Span::styled(&text[at..], style));
    }
    Cell::from(Line::from(spans))
}

pub(super) fn rating(r: u8) -> String {
    stars(r)
}

/// A column of the track list.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(super) enum Col {
    Title,
    Artist,
    Album,
    Genre,
    /// My Tags (not a sort field).
    Tags,
    Rating,
    Added,
    Plays,
    Bpm,
    /// How far from the playing track's tempo.
    BpmGap,
    Key,
    Time,
    /// A plugin's field (`sound.bpm`).
    Field(FieldName),
}

impl Col {
    pub(super) fn field(self) -> Option<SortField> {
        Some(match self {
            Col::Title => SortField::Title,
            Col::Artist => SortField::Artist,
            Col::Album => SortField::Album,
            Col::Genre => SortField::Genre,
            Col::Tags | Col::BpmGap => return None,
            Col::Rating => SortField::Rating,
            Col::Added => SortField::Added,
            Col::Plays => SortField::Plays,
            Col::Bpm => SortField::Bpm,
            Col::Key => SortField::Key,
            Col::Time => SortField::Time,
            Col::Field(name) => SortField::Field(name),
        })
    }

    pub(super) fn name(self) -> &'static str {
        match self {
            Col::BpmGap => "ΔBPM",
            _ => self.field().map_or("My Tags", sort_label),
        }
    }

    pub(super) fn of(f: SortField) -> Option<Col> {
        [
            Col::Title,
            Col::Artist,
            Col::Album,
            Col::Genre,
            Col::Rating,
            Col::Added,
            Col::Plays,
            Col::Bpm,
            Col::Key,
            Col::Time,
        ]
        .into_iter()
        .find(|c| c.field() == Some(f))
        .or(match f {
            SortField::Field(name) => Some(Col::Field(name)),
            _ => None,
        })
    }

    pub(super) fn width(self) -> Constraint {
        match self {
            Col::Title => Constraint::Fill(3),
            Col::Artist | Col::Album => Constraint::Fill(2),
            Col::Genre => Constraint::Fill(1),
            Col::Tags => Constraint::Fill(2),
            Col::Rating => Constraint::Length(7),
            Col::Added => Constraint::Length(10),
            Col::Plays | Col::Bpm | Col::BpmGap => Constraint::Length(6),
            Col::Key => Constraint::Length(4),
            Col::Time => Constraint::Length(6),
            // Room for its name (or as wide as its analyzer says), and the sort's arrow.
            Col::Field(name) => {
                let named = || unicode_width::UnicodeWidthStr::width(name.as_str()).max(5) as u16;
                Constraint::Length(field_hint(name).and_then(|h| h.width).unwrap_or_else(named) + 1)
            }
        }
    }
}

/// How the field `name` (`sound.bpm`) is shown, as its analyzer says: read from its manifest,
/// never asked of its plugin.
fn field_hint(name: FieldName) -> Option<&'static FieldDisplay> {
    let (plugin, field) = name.as_str().split_once('.')?;
    crate::plugins::host().ok()?.display(plugin, field)
}

/// A plugin's field's value as its column shows it: as its analyzer says (`hint`), else numbers to
/// two places at most and a list joined; one worked out with nothing to show as a faint dash (a
/// track not analysed has nothing there at all). Numbers are on the right, a meter on the left.
pub(super) fn field_cell(v: &FieldValue, hint: Option<&FieldDisplay>) -> Line<'static> {
    if let Some(h) = hint.filter(|_| *v != FieldValue::Null) {
        let shown = h.show(v);
        return match (h.format, v) {
            (Some(FieldFormat::Meter), _) => Line::styled(shown, fg(theme::current().accent)),
            (_, FieldValue::Number(_) | FieldValue::Integer(_)) => {
                Line::styled(shown, fg(theme::current().warning)).right_aligned()
            }
            (_, FieldValue::Boolean(_)) => Line::styled(shown, dim()),
            _ => Line::styled(shown, fg(theme::current().info)),
        };
    }
    match v {
        FieldValue::Null | FieldValue::Structured(_) => Line::styled("-", faint()).right_aligned(),
        FieldValue::Number(n) => {
            let s = format!("{n:.2}");
            Line::styled(s.trim_end_matches('0').trim_end_matches('.').to_string(), fg(theme::current().warning))
                .right_aligned()
        }
        FieldValue::Integer(n) => Line::styled(n.to_string(), fg(theme::current().warning)).right_aligned(),
        FieldValue::Boolean(b) => Line::styled(if *b { "yes" } else { "no" }, dim()),
        FieldValue::String(s) => Line::styled(s.clone(), fg(theme::current().info)),
        FieldValue::Strings(all) => Line::styled(all.join(", "), fg(theme::current().info)),
    }
}

/// The columns that fit (ratings only when asked for), plus the sort column when it wouldn't
/// show otherwise.
pub(super) fn columns(width: u16, sort: Option<SortKey>, ratings: bool, tags: bool) -> Vec<Col> {
    let mut v = vec![Col::Title, Col::Artist];
    if width >= 110 {
        v.push(Col::Album);
    }
    if width >= 140 {
        v.push(Col::Genre);
    }
    if tags {
        v.push(Col::Tags);
    }
    if ratings {
        v.push(Col::Rating);
    }
    if let Some(c) =
        sort.and_then(|k| Col::of(k.field)).filter(|c| !v.contains(c) && !matches!(c, Col::Bpm | Col::Key | Col::Time))
    {
        v.push(c);
    }
    v.extend([Col::Bpm, Col::Key, Col::Time]);
    v
}

/// `cols` with the columns of the plugins' `fields` asked for, in order, before tempo, key and
/// time (one already there, as the sort column, staying where it is).
pub(super) fn with_fields(mut cols: Vec<Col>, fields: &[FieldName]) -> Vec<Col> {
    let at = cols.len().saturating_sub(3);
    let more: Vec<Col> = fields.iter().map(|&f| Col::Field(f)).filter(|c| !cols.contains(c)).collect();
    cols.splice(at..at, more);
    cols
}

/// `cols` with the distance from `master`'s tempo beside the tempo, where there's room for it.
pub(super) fn with_gap(mut cols: Vec<Col>, master: Option<f64>, width: u16) -> Vec<Col> {
    if master.is_some()
        && width >= ROOM_FOR_GAP
        && let Some(at) = cols.iter().position(|c| *c == Col::Bpm)
    {
        cols.insert(at + 1, Col::BpmGap);
    }
    cols
}

/// The key the track list's keys are matched against, and whose file it is: the playing track's,
/// or with nothing playing (or no key to go on), the selected track's.
fn mix_from(app: &App) -> Option<(Camelot, String)> {
    if let Some(n) = &app.now
        && let Some(k) = n.key
    {
        return Some((k, n.track.file_path.clone()));
    }
    let l = app.loaded.as_ref()?;
    let t = &l.library.tracks[*app.visible.get(app.track_state.selected()?)?];
    Some((Camelot::parse(&t.key)?, t.file_path.clone()))
}

/// `t`'s key in `notation`, or as rekordbox stored it when it isn't one.
fn written(key: Option<Camelot>, t: &Track, notation: Notation) -> String {
    key.map_or_else(|| t.key.clone(), |k| notation.write(k))
}

/// How `t` in the key `k` mixes with `from`'s key on the Camelot wheel (same key, ±1 or relative),
/// other than `from`'s own track.
fn mixes_with(from: &Option<(Camelot, String)>, t: &Track, k: Option<Camelot>) -> Option<Relation> {
    from.as_ref().filter(|(_, path)| *path != t.file_path).and_then(|(key, _)| key.relation(k?))
}

/// A number on the right of its column. `Line::styled` would copy it: it splits text into lines.
fn number(s: String, style: Style) -> Cell<'static> {
    Cell::from(Line::from(Span::raw(s)).style(style).right_aligned())
}

/// A cell with nothing in it. `Cell::new("")` allocates a line for it, and `Cell::default()` spans no
/// columns, so the cells after it would move left.
fn empty() -> Cell<'static> {
    Cell::from(Text::default())
}

fn draw_tracks(f: &mut Frame, app: &mut App, area: Rect) {
    let focused = app.focus == Focus::Tracks;
    let (heading, count) = match &app.loaded {
        Some(l) => (l.playlist_name(), app.visible.len()),
        None => ("Tracks".to_string(), 0),
    };
    let left_out = app.loaded.as_ref().map_or(0, |l| l.left_out());
    let mut left = pane_start(focused);
    left.extend([
        Span::styled(heading, if focused { bold(theme::current().info) } else { bold(theme::current().dim) }),
        Span::styled(format!(" {count} "), faint()),
    ]);
    if left_out > 0 {
        left.push(Span::styled(format!("· {left_out} not on this drive "), dim()));
    }
    if !app.marks.is_empty() {
        left.push(Span::styled(format!("{}{} ", icons::CHECK.get(), app.marks.len()), bold(theme::current().accent)));
    }
    if app.loaded.as_ref().is_some_and(|l| l.stale) {
        left.push(Span::styled("unplugged ", bold(theme::current().critical)));
    }
    if area.height <= 1 {
        return title_row(f, Line::from(left), focused, area);
    }
    let mut b = block(Line::from(left), focused);
    let mix = mix_from(app);
    // The key that green keys mix with, the search and the sort, on the right of the title.
    let mut right = Vec::new();
    if let Some((k, _)) = &mix
        && !app.visible.is_empty()
    {
        right.push(Span::styled(format!(" {} {} ", icons::MIX.get(), k.code()), fg(theme::current().good)));
    }
    if !app.query.is_empty() {
        right.push(Span::styled(" / ", theme::key()));
        right.push(Span::styled(clip(&app.query, 28), text()));
        if app.search_all {
            right.push(Span::styled(" whole drive", fg(theme::current().info)));
        }
        right.push(Span::raw(" "));
    }
    if let Some(k) = app.sort {
        right.push(Span::styled(
            format!(" {} {} ", sort_label(k.field), if k.descending { "↓" } else { "↑" }),
            fg(theme::current().warning),
        ));
    }
    if !right.is_empty() {
        b = b.title_top(Line::from(right).right_aligned());
    }
    let Some(l) = &app.loaded else {
        if app.scanning() {
            return f.render_widget(b, area);
        }
        if app.loading.is_none() {
            return crate::tui::first_run::draw_empty(f, app, b, area);
        }
        let msg = Paragraph::new(Line::styled("Reading library…", dim()));
        return f.render_widget(msg.alignment(Alignment::Center).block(b), area);
    };

    let cols = columns(area.width, app.sort, app.show_ratings, app.show_tags_column);
    let cols = with_fields(cols, &app.field_columns);
    // Against the master: the player has one deck, so it's the track playing.
    let master = app.now.as_ref().map(|n| n.bpm_at(app.heard_ms())).filter(|bpm| *bpm > 0.0);
    let cols = with_gap(cols, master, area.width);
    let values = l.values().cloned();
    let my_tags = match &l.my_tags {
        crate::tui::app::MyTags::Read(t) => Some(t.clone()),
        _ => None,
    };
    let playing_path = app.now.as_ref().filter(|n| n.root == l.root()).map(|n| n.track.file_path.as_str());
    let t = app.started.elapsed().as_secs_f32();
    let eq = ["▁", "▃", "▅", "▇", "▅", "▃"];
    let paused = !app.is_playing();

    // Narrow columns first: playing or marked, color, problems. An analyzer's key has a `~` before
    // it, after the room for a mark: a column wider once its values are read.
    let heard_keys = app.analyzed_roles.key.is_some() && values.is_some();
    let mut widths = vec![Constraint::Length(1), Constraint::Length(1), Constraint::Length(1)];
    widths.extend(cols.iter().map(|c| match c {
        Col::Key if heard_keys => Constraint::Length(5),
        c => c.width(),
    }));
    let header: Vec<Cell> = ["", "", ""]
        .into_iter()
        .map(Cell::from)
        .chain(cols.iter().map(|c| {
            let name = c.name();
            match app.sort.filter(|k| Some(k.field) == c.field()) {
                Some(k) => Cell::from(Span::styled(
                    format!("{name}{}", if k.descending { "↓" } else { "↑" }),
                    bold(theme::current().warning),
                )),
                None => Cell::from(Span::styled(name, bold(theme::current().dim))),
            }
        }))
        .collect();

    // Where the headers are, for sorting by clicking one (as the table lays them out: a column
    // for the highlight symbol, then the columns one space apart). Under 3 rows the pane has no
    // room for them: the row under its top border is its bottom border, or another pane's.
    let height = area.height.saturating_sub(2).min(1);
    let inner = Rect { x: area.x + 1, y: area.y + 1, width: area.width.saturating_sub(2), height };
    let cells = Rect { x: inner.x + 1, width: inner.width.saturating_sub(1), ..inner };
    let rects = Layout::horizontal(widths.clone()).flex(Flex::Start).spacing(1).split(cells);
    app.areas.columns = cols.iter().zip(rects.iter().skip(3)).filter_map(|(c, r)| Some((c.field()?, *r))).collect();

    // Build only the rows on screen: libraries run to tens of thousands of tracks, redrawn at 60 fps.
    let page = area.height.saturating_sub(3) as usize;
    let len = app.visible.len();
    let sel = app.track_state.selected();
    let offset = scroll_window(app.track_state.offset(), sel, page, len);
    *app.track_state.offset_mut() = offset;
    let window = &app.visible[offset..(offset + page).min(len)];
    let mix_bg = theme::behind(theme::current().mixes);
    // Keys that mix have the way they mix beside them. Where nothing can go behind them, they're
    // underlined too.
    let mix_style = if theme::flat() { Modifier::UNDERLINED } else { Modifier::empty() };
    let (notation, key_palette) = (app.deck.notation, app.deck.key_palette);
    let played = &app.played_tracks;
    // In an artist's folder, the artist's name shows where each track credits them.
    let credited = match &l.node {
        NodeId::Group(Category::Artist, key) => l.grouped(Category::Artist, key).map(|g| g.label.trim().to_string()),
        _ => None,
    };
    let lit = bold(theme::current().secondary);

    let rows: Vec<Row> = window
        .iter()
        .map(|&i| {
            let tr: &Track = &l.library.tracks[i];
            let is_playing = playing_path == Some(tr.file_path.as_str());
            let marked = app.marks.contains(&tr.file_path);
            let indicator = if is_playing {
                let sym = match (paused, theme::reduced_motion()) {
                    (true, _) => icons::PAUSE.get(),
                    (false, true) => icons::PLAY.get(),
                    (false, false) => eq[(t * 8.0) as usize % eq.len()],
                };
                Span::styled(sym, bold(theme::current().accent))
            } else if marked {
                Span::styled(icons::CHECK.get(), bold(theme::current().accent))
            } else {
                Span::raw(" ")
            };
            let color = tr.color.map_or(Span::raw(" "), theme::colour_dot);
            let problem = if l.problems.is_missing(i) {
                Span::styled(icons::CROSS.get(), bold(theme::current().critical))
            } else if l.problems.has_copies(i) {
                Span::styled(icons::NEAR.get(), fg(theme::current().warning))
            } else {
                Span::raw(" ")
            };
            let title_style = if is_playing { bold(theme::current().accent) } else { text() };
            // Where the track has no key or BPM, an analyzer's, with a `~` before it: not on the
            // drive. A mark, as not every terminal shows italics.
            let (heard_key, heard_bpm) = app.analyzed_roles.of(values.as_deref(), tr);
            let key = Camelot::parse(&tr.key).or(heard_key);
            let bpm = heard_bpm.unwrap_or(tr.bpm);
            let heard = |by: bool| if by { "~" } else { "" };
            let narrow = [Cell::from(indicator), Cell::from(color), Cell::from(problem)];
            // Sized once: pushed a column at a time, it would grow twice a row.
            let mut cells = Vec::with_capacity(narrow.len() + cols.len());
            cells.extend(narrow);
            for c in &cols {
                cells.push(match c {
                    Col::Title => lit_up(&tr.title, credited.as_deref(), title_style, lit),
                    Col::Artist => lit_up(
                        &tr.artist,
                        credited.as_deref(),
                        fg(theme::mix(theme::current().text, theme::current().dim, 0.4)),
                        lit,
                    ),
                    Col::Album => Cell::from(Span::styled(tr.album.as_str(), dim())),
                    Col::Genre => Cell::from(Span::styled(tr.genre.as_str(), dim())),
                    Col::Tags => {
                        let tags = my_tags.as_ref().map_or(&[][..], |t| t.of(tr));
                        let names: Vec<&str> = tags.iter().map(|t| t.rsplit('/').next().unwrap_or(t)).collect();
                        Cell::from(Span::styled(names.join(", "), fg(theme::current().secondary)))
                    }
                    Col::Rating => Cell::from(Span::styled(rating(tr.rating), fg(theme::current().warning))),
                    Col::Added => Cell::from(Span::styled(tr.date_added.chars().take(10).collect::<String>(), dim())),
                    Col::Plays => number(tr.play_count.to_string(), dim()),
                    Col::Bpm => {
                        let shown =
                            if bpm > 0.0 { format!("{}{bpm:.1}", heard(heard_bpm.is_some())) } else { String::new() };
                        number(shown, fg(theme::current().warning))
                    }
                    Col::BpmGap => {
                        let gap = master.filter(|_| bpm > 0.0 && !is_playing).map(|m| bpm - m);
                        gap.map_or_else(empty, |g| Cell::from(Span::styled(format!("{g:>+6.1}"), dim())))
                    }
                    Col::Key => {
                        let own = key.and_then(|k| key_palette.colour(k)).filter(|_| !theme::flat());
                        let name = own.map_or(fg(theme::current().info), theme::chip);
                        // The `~` only on an analyzer's key: a second string for every row's key would
                        // show in the frame budgets.
                        let mut shown_key = written(key, tr, notation);
                        if heard_key.is_some() {
                            shown_key.insert(0, '~');
                        }
                        match mixes_with(&mix, tr, key) {
                            Some(r) => Cell::from(Line::from(vec![
                                Span::styled(relation_mark(r), bold(key_relation_color(r))),
                                Span::styled(
                                    shown_key,
                                    own.map_or(bold(theme::current().good), theme::chip).add_modifier(mix_style),
                                ),
                            ]))
                            .style(mix_bg),
                            // No mark's room left blank, by the column's own margin.
                            None if own.is_none() => Cell::from(Span::styled(format!(" {shown_key}"), name)),
                            None => Cell::from(Line::from(vec![Span::raw(" "), Span::styled(shown_key, name)])),
                        }
                    }
                    Col::Time => number(clock(tr.duration_secs as f64), dim()),
                    Col::Field(name) => {
                        let value = values.as_ref().and_then(|v| v.get(tr.id, name.as_str()));
                        Cell::from(value.map(|v| field_cell(v, field_hint(*name))).unwrap_or_default())
                    }
                });
            }
            let row = Row::new(cells);
            match (marked, played.contains(&tr.file_path) && !is_playing) {
                (true, _) => row.style(theme::behind(theme::current().marked)),
                (false, true) => row.style(Modifier::DIM),
                (false, false) => row,
            }
        })
        .collect();

    let table = Table::new(rows, widths)
        .header(Row::new(header))
        .block(b)
        .column_spacing(1)
        .highlight_spacing(HighlightSpacing::Always)
        .row_highlight_style(if focused { theme::selected() } else { theme::unfocused() })
        .highlight_symbol(Span::styled(icons::SELECTED.get(), fg(theme::current().accent)));
    let mut window_state = TableState::default().with_selected(sel.map(|s| s - offset));
    f.render_stateful_widget(table, area, &mut window_state);

    if app.visible.is_empty() && area.height > 4 {
        let why = if !app.query.is_empty() {
            "Nothing matches the search."
        } else if l.reading_set() {
            "Reading the sets…"
        } else if left_out > 0 {
            "None of its tracks are on this drive."
        } else {
            "Nothing in this list."
        };
        let r = Rect { y: area.y + 3, height: 1, ..area.inner(Margin { vertical: 0, horizontal: 2 }) };
        f.render_widget(Paragraph::new(Line::styled(why, dim())).alignment(Alignment::Center), r);
    }
    if app.visible.len() > page {
        let mut sb = ScrollbarState::new(app.visible.len()).position(app.track_state.selected().unwrap_or(0));
        f.render_stateful_widget(
            Scrollbar::new(ScrollbarOrientation::VerticalRight)
                .begin_symbol(None)
                .end_symbol(None)
                .thumb_style(fg(theme::current().dim))
                .track_style(faint()),
            area.inner(Margin { vertical: 1, horizontal: 0 }),
            &mut sb,
        );
    }
}

/// The selected track's details: everything rekordbox knows about it, what's wrong with it, the
/// playlists it's in, plugins' panels, and the tracks that mix into it (playable and taggable
/// from here).
fn draw_track_details(f: &mut Frame, app: &mut App, area: Rect) {
    let focused = app.focus == Focus::Details;
    if area.height <= 1 {
        return title_row(f, pane_title("Track", focused), focused, area);
    }
    let b = block(pane_title("Track", focused), focused);
    let inner = b.inner(area).inner(Margin { vertical: 0, horizontal: 1 });
    f.render_widget(b, area);
    let (Some(l), Some(i)) = (&app.loaded, app.selected_track()) else {
        f.render_widget(Paragraph::new(Line::styled("No track selected.", dim())), inner);
        return;
    };
    let t = &l.library.tracks[i];
    let w = inner.width as usize;
    let mut lines = vec![
        Line::styled(clip(if t.title.is_empty() { "Untitled" } else { &t.title }, w), bold(theme::current().text)),
        Line::styled(clip(&t.artist, w), bold(theme::current().accent)),
    ];
    let mut chips: Vec<Span> = Vec::new();
    if let Some(c) = t.color {
        chips.extend([theme::colour_dot(c), Span::raw(" ")]);
    }
    if t.bpm > 0.0 {
        chips.push(Span::styled(format!("{:.2} BPM  ", t.bpm), fg(theme::current().warning)));
    }
    match crate::tui::keys::Camelot::parse(&t.key) {
        Some(k) => chips.push(Span::styled(format!("{} {}  ", k.code(), k.note()), fg(theme::current().info))),
        None if !t.key.is_empty() => chips.push(Span::styled(format!("{}  ", t.key), fg(theme::current().info))),
        None => {}
    }
    chips.push(Span::styled(clock(t.duration_secs as f64), dim()));
    if t.rating > 0 {
        chips.push(Span::styled(format!("  {}", rating(t.rating)), fg(theme::current().warning)));
    }
    lines.push(Line::from(fit(chips, w)));
    // Problems early, so they show even in a short panel.
    if l.problems.is_missing(i) {
        lines.push(Line::styled(
            clip(&format!("{} the audio file isn't on the drive", icons::CROSS.get()), w),
            bold(theme::current().critical),
        ));
    }
    let others: Vec<usize> = l.problems.others(i).collect();
    if let Some(&o) = others.first() {
        let other = &l.library.tracks[o];
        let more = if others.len() > 1 { format!(" (+{} more)", others.len() - 1) } else { String::new() };
        lines.push(Line::styled(
            clip(&format!("{} also at {}{more}", icons::NEAR.get(), other.file_path), w),
            fg(theme::current().warning),
        ));
    }
    let mut about: Vec<String> =
        [&t.album, &t.remixer, &t.mix_name].into_iter().filter(|s| !s.is_empty()).cloned().collect();
    if t.year > 0 {
        about.push(t.year.to_string());
    }
    if !about.is_empty() {
        lines.push(Line::styled(clip(&about.join(" · "), w), dim()));
    }
    let kv = |k: &str, v: String| Line::from(vec![Span::styled(format!("{k:<8}"), faint()), Span::styled(v, text())]);
    for (k, v) in [("genre", &t.genre), ("label", &t.label)] {
        if !v.is_empty() {
            lines.push(kv(k, clip(v, w.saturating_sub(8))));
        }
    }
    let played = if t.play_count > 0 { format!("played {}×", t.play_count) } else { "never played".into() };
    let added = if t.date_added.is_empty() { String::new() } else { format!("added {} · ", t.date_added) };
    lines.push(Line::styled(clip(&format!("{added}{played}"), w), dim()));
    let mut format = vec![t.file_path.rsplit('.').next().unwrap_or("").to_uppercase()];
    if t.bitrate > 0 {
        format.push(format!("{} kbps", t.bitrate));
    }
    if t.sample_rate > 0 {
        format.push(format!("{:.1} kHz", t.sample_rate as f64 / 1000.0));
    }
    if t.sample_depth > 0 {
        format.push(format!("{}-bit", t.sample_depth));
    }
    if t.file_size > 0 {
        format.push(bytes(t.file_size));
    }
    lines.push(Line::styled(clip(&format.join(" · "), w), faint()));
    if !t.comment.trim().is_empty() {
        lines.push(Line::styled(clip(&format!("“{}”", t.comment.trim()), w), dim().add_modifier(Modifier::ITALIC)));
    }

    let details = app.details.as_ref().filter(|_| app.details_current());
    let playlists = details.map_or(&[][..], |d| &d.playlists[..]);
    // The details first, then the playlists, then the matches, when there's room for them.
    let matches_h = if inner.height >= 12 { 4 } else { 0 };
    let info_h = (lines.len() as u16).min(inner.height.saturating_sub(matches_h));
    let room = inner.height - info_h - matches_h;
    let lists_h = if playlists.is_empty() || room < 2 { 0 } else { (playlists.len() as u16 + 1).min(room).min(4) };
    // Plugins' panels in what's left, before the matches: a panel's title and a row at least.
    let panels_h = crate::tui::plugins::panels::height(app, room - lists_h);
    let [info, lists_area, panels_area, mixes] = Layout::vertical([
        Constraint::Length(info_h),
        Constraint::Length(lists_h),
        Constraint::Length(panels_h),
        Constraint::Min(0),
    ])
    .areas(inner);
    f.render_widget(Paragraph::new(lines), info);
    if lists_h > 0 {
        draw_in_playlists(f, lists_area, playlists, lists_h as usize - 1);
    }
    let why = if app.details_lookup_failed() {
        "couldn't look for matches (! says why)"
    } else if details.is_none() {
        "finding matches…"
    } else if crate::tui::keys::Camelot::parse(&t.key).is_none() {
        "no key to match"
    } else {
        "nothing in a compatible key and tempo"
    };
    let matches = details.map(|d| &d.matches);
    let rows = draw_matches(f, mixes, matches, None, why, &mut app.details_state, focused);
    app.areas.matches = rows;
    if panels_h > 0 {
        crate::tui::plugins::panels::draw(f, app, panels_area);
    }
}

/// The queue panel (the crate): a row for the picks played, folded until it's opened, then the
/// picks still to play, numbered in the order they play (filled ones marked); then the list it
/// plays on with, and as many of that list's next tracks as there's room for.
fn draw_crate(f: &mut Frame, app: &mut App, area: Rect) {
    let focused = app.focus == Focus::Crate;
    let list = &app.crate_list;
    let up = list.up_next().count();
    let mut heading = pane_start(focused);
    heading.push(Span::styled("Queue", if focused { bold(theme::current().info) } else { bold(theme::current().dim) }));
    if up > 0 {
        heading.push(Span::styled(format!(" {up} up next {} ", clock(list.up_next_secs() as f64)), faint()));
    } else {
        heading.push(Span::raw(" "));
    }
    if area.height <= 1 {
        return title_row(f, Line::from(heading), focused, area);
    }
    let b = block(Line::from(heading), focused);
    let inner = b.inner(area);
    f.render_widget(b, area);
    let rows = app.crate_rows();
    let filled = list.items.iter().any(|t| t.filled);
    let cols = QueueColumns::new(inner.width.saturating_sub(1), filled, list.up_next().count());
    // The picks take the room they need, leaving "next from" a line and a track when there's one.
    let room = inner.height;
    let has_from = !app.queue.is_empty();
    let keep = if has_from && room >= 4 { 3 } else { 0 };
    let want = if list.is_empty() { 2 } else { rows.len() as u16 };
    let picks_h = want.min(room - keep);
    let [picks_area, from_area] = Layout::vertical([Constraint::Length(picks_h), Constraint::Min(0)]).areas(inner);
    if has_from && from_area.height >= 2 {
        let lines = next_from(app, &cols, from_area.height as usize - 1);
        let [_, from_area] = Layout::vertical([Constraint::Length(1), Constraint::Min(0)]).areas(from_area);
        // In line with the picks, past where the selected one's marked.
        let [_, from_area] = Layout::horizontal([Constraint::Length(1), Constraint::Min(0)]).areas(from_area);
        f.render_widget(Paragraph::new(lines), from_area);
    }
    if list.is_empty() {
        let scopes = keymap::scopes(app);
        let ways = [
            key_says(&scopes, Act::QueueNext, " plays the selected track next", dim()),
            key_says(&scopes, Act::CrateAdd, " adds it to the end", dim()),
        ];
        let ways: Vec<Vec<Span>> = ways.into_iter().filter(|w| !w.is_empty()).collect();
        let mut said = vec![Span::styled("Nothing picked.", dim())];
        for (i, way) in ways.into_iter().enumerate() {
            said.push(Span::styled(if i == 0 { " " } else { ", " }, dim()));
            said.extend(way);
        }
        if said.len() > 1 {
            said.push(Span::styled(".", dim()));
        }
        let p = Paragraph::new(vec![Line::from(said)]).wrap(Wrap { trim: true });
        f.render_widget(p, picks_area);
        return;
    }
    app.areas.crate_rows = picks_area;
    let root = app.loaded.as_ref().map(|l| l.root().to_path_buf());
    let next = list.items.iter().position(|t| !t.played);
    // Each pick still to play by its place in line.
    let mut place = 0;
    let numbers: Vec<Option<usize>> = (list.items.iter())
        .map(|t| {
            (!t.played).then(|| {
                place += 1;
                place
            })
        })
        .collect();
    let items: Vec<ListItem> = (rows.iter())
        .map(|&row| match row {
            QueueRow::Played(n) => {
                let fold = if app.crate_open { icons::OPEN.get() } else { icons::CLOSED.get() };
                ListItem::new(Line::styled(format!("{fold} {n} played"), faint()))
            }
            QueueRow::Pick(i) => {
                let item = &list.items[i];
                let t = &item.track;
                let (title, artist) = match (list.is_playing(i), item.played) {
                    (true, _) => (bold(theme::current().accent), dim()),
                    (false, true) => (faint(), faint()),
                    (false, false) => (text(), dim()),
                };
                let digits = cols.number - 1;
                let number = numbers[i].map_or_else(|| " ".repeat(cols.number), |n| format!("{n:>digits$} "));
                let mut name = vec![Span::styled(t.title.clone(), title)];
                if next == Some(i) {
                    name.push(Span::styled(" next", bold(theme::current().info)));
                }
                let mut by = vec![Span::styled(t.artist.clone(), artist)];
                if root.as_ref() != Some(&item.root) {
                    by.push(Span::styled(format!(" · {}", item.drive), faint()));
                }
                let (bpm, key) = match item.played {
                    true => (faint(), faint()),
                    false => (fg(theme::current().warning), fg(theme::current().info)),
                };
                let mut right = Vec::new();
                if cols.fill > 0 {
                    right.push(Span::styled(if item.filled { "fill " } else { "     " }, faint()));
                }
                let tempo = if t.bpm > 0.0 { format!("{:>3.0} ", t.bpm) } else { "    ".to_string() };
                right.push(Span::styled(tempo, bpm));
                right.push(Span::styled(format!("{:<3}", t.key), key));
                ListItem::new(cols.line(Span::styled(number, faint()), name, by, right))
            }
        })
        .collect();
    let list = List::new(items)
        .highlight_style(if focused { theme::selected() } else { theme::unfocused() })
        .highlight_symbol(Span::styled(icons::SELECTED.get(), fg(theme::current().accent)));
    app.crate_state.fit(picks_area.height as usize, rows.len());
    f.render_stateful_widget(list, picks_area, &mut app.crate_state);
}

/// The queue panel's columns: a pick's place, title and artist, then its tempo and key flush right.
struct QueueColumns {
    /// A place in line and the space after it: two digits, or as many as the last place has.
    number: usize,
    title: usize,
    artist: usize,
    /// The width the "fill" mark takes, when a pick has it.
    fill: usize,
}

impl QueueColumns {
    /// Tempo and key: "128 11B".
    const RIGHT: usize = 7;

    /// Columns `width` wide for `up` picks up next.
    fn new(width: u16, filled: bool, up: usize) -> QueueColumns {
        let number = up.max(10).ilog10() as usize + 2;
        let fill = if filled { 5 } else { 0 };
        let left = (width as usize).saturating_sub(number + Self::RIGHT + fill + 1);
        // Narrow, the title has them all: the artist only shows with room for both.
        let artist = if left < 24 { 0 } else { (left - 2) / 3 };
        let title = left.saturating_sub(if artist > 0 { artist + 2 } else { 0 });
        QueueColumns { number, title, artist, fill }
    }

    fn line<'a>(
        &self,
        number: Span<'a>,
        title: Vec<Span<'a>>,
        artist: Vec<Span<'a>>,
        right: Vec<Span<'a>>,
    ) -> Line<'a> {
        let mut spans = vec![number];
        spans.extend(cell(title, self.title));
        if self.artist > 0 {
            spans.push(Span::raw("  "));
            spans.extend(cell(artist, self.artist));
        }
        if !right.is_empty() {
            spans.push(Span::raw(" "));
            spans.extend(right);
        }
        Line::from(spans)
    }
}

/// `spans` in exactly `width` columns: cut short with an ellipsis, or padded.
fn cell(spans: Vec<Span<'_>>, width: usize) -> Vec<Span<'_>> {
    let mut out = fit(spans, width);
    let used: usize = out.iter().map(Span::width).sum();
    if used < width {
        out.push(Span::raw(" ".repeat(width - used)));
    }
    out
}

/// What the queue plays on with after its picks: "next from" and the list's name, then up to
/// `room` lines of it in all (at least one), its next tracks in the queue's columns.
fn next_from(app: &App, cols: &QueueColumns, room: usize) -> Vec<Line<'static>> {
    let q = &app.queue;
    let name = if q.name.is_empty() { q.drive.clone() } else { q.name.clone() };
    let mut lines = vec![Line::from(vec![Span::styled("next from ", faint()), Span::styled(name, dim())])];
    let mut after: Vec<usize> = q.order.iter().skip(q.pos + 1).copied().collect();
    if app.repeat == crate::tui::app::Repeat::All {
        after.extend(q.order.iter().take(q.pos + 1));
    }
    for &i in after.iter().take(room - 1) {
        let t = q.track(i);
        let title = vec![Span::styled(t.title.clone(), dim())];
        let artist = vec![Span::styled(t.artist.clone(), faint())];
        let line = cols.line(Span::raw(" ".repeat(cols.number)), title, artist, Vec::new());
        lines.push(Line::from(line.spans.into_iter().map(owned).collect::<Vec<_>>()));
    }
    lines
}

fn owned(s: Span<'_>) -> Span<'static> {
    Span::styled(s.content.into_owned(), s.style)
}
