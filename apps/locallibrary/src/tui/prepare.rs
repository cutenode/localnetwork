//! The Prepare view: a checklist for getting tonight's drives ready, run top to bottom, then the
//! jobs that put a drive right. Each row is a step of [`STEPS`], says where it stands, and runs
//! what the palette runs. The actions menus (`e`, here and in the Drives view) offer the same
//! steps by the same letters, and a row that can't run now says why.

use std::borrow::Cow;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::LazyLock;

use ratatui::Frame;
use ratatui::layout::{Position, Rect};
use ratatui::text::{Line, Span, Text};
use ratatui::widgets::{List, ListItem, ListState, Paragraph};
use unicode_width::UnicodeWidthStr;

use super::app::App;
use super::icons;
use super::keymap::{self, Act, Scope};
use super::theme::{self, bold, dim, faint, fg, text};
use super::ui::{block, clip, fit, pane_title, wrap_text};

pub mod done;
pub mod run;
mod state;

/// Where a step sits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Group {
    /// The checklist for a set, in the order it's run.
    Tonight,
    /// What puts a drive right, each on its own.
    Fix,
}

impl Group {
    fn title(self) -> &'static str {
        match self {
            Group::Tonight => "Tonight:",
            Group::Fix => "Fix:",
        }
    }
}

/// A step: what it runs, what the row calls it, its letter in the actions menus, its group, and
/// where it stands now (nothing to say: no spans).
pub struct Step {
    /// `None` for the drives step, which has no job of its own: it picks tonight's drives.
    pub act: Option<Act>,
    pub label: &'static str,
    pub letter: char,
    pub group: Group,
    state: fn(&App, &Path) -> Vec<Span<'static>>,
    /// A step with no act: what it's for.
    about: &'static str,
}

fn step(act: Act, label: &'static str, letter: char, group: Group) -> Step {
    Step { act: Some(act), label, letter, group, state: state::none, about: "" }
}

fn own(label: &'static str, letter: char, about: &'static str) -> Step {
    Step { act: None, label, letter, group: Group::Tonight, state: state::none, about }
}

impl Step {
    fn shows(mut self, state: fn(&App, &Path) -> Vec<Span<'static>>) -> Step {
        self.state = state;
        self
    }
}

/// The steps, in the order they're listed and run. A letter is the label's first where that's
/// free, else the one the actions menus gave the job before (Pack's `p` is Players' now, so it
/// takes its next free letter).
pub static STEPS: LazyLock<[Step; 11]> = LazyLock::new(|| {
    [
        own(
            "drives",
            'd',
            "which drives go tonight, each in its lane: the open one and its export's clones to begin with",
        )
        .shows(state::drives),
        step(Act::Players, "players", 'p', Group::Tonight),
        step(Act::Pull, "save", 's', Group::Tonight).shows(state::save),
        step(Act::SyncGroup, "sync", 'y', Group::Tonight).shows(state::sync),
        step(Act::Pack, "pack", 'a', Group::Tonight).shows(state::pack),
        step(Act::SetPrep, "check", 'c', Group::Tonight).shows(state::check),
        step(Act::Eject, "eject", 'e', Group::Tonight).shows(state::eject),
        step(Act::RestorePlaylist, "bring back a playlist", 'b', Group::Fix),
        step(Act::Replay, "replay edits rekordbox overwrote", 'r', Group::Fix),
        step(Act::SmartApply, "fill the smart playlists", 'f', Group::Fix),
        step(Act::Undo, "undo the last change", 'u', Group::Fix).shows(state::undo),
    ]
});

/// Under this many columns, what a step does goes on the lines under it.
const WIDE: u16 = 100;
/// Room for the groups' titles.
const GROUP: usize = 9;
/// Room for a step's key in the view.
const KEY: usize = 3;
/// The gap between columns.
const GAP: usize = 2;
/// Spaces to pad with, borrowed rather than made each frame.
const SPACES: &str = "                                                                                ";

/// `n` spaces, as many as [`SPACES`] holds at most.
fn pad(n: usize) -> &'static str {
    &SPACES[..n.min(SPACES.len())]
}

/// A step's row as far as it never changes: its group's title (on the group's first row), its
/// label padded to its group's widest (and that width), and what it does.
struct Row {
    group: String,
    label: String,
    width: usize,
    about: &'static str,
}

/// Each step's row, worked out once: looking what a job does up in the keymap every frame was a
/// third of what listing the jobs added to a frame.
static ROWS: LazyLock<Vec<Row>> = LazyLock::new(|| {
    let widest = |g: Group| STEPS.iter().filter(|s| s.group == g).map(|s| s.label.width()).max().unwrap_or(0);
    let row = |(i, s): (usize, &Step)| {
        let first = i == 0 || STEPS[i - 1].group != s.group;
        let group = if first { s.group.title() } else { "" };
        let w = widest(s.group);
        let about = s.act.map_or(s.about, keymap::about);
        Row { group: format!("{group:<GROUP$}"), label: format!("{:<w$}", s.label), width: w, about }
    };
    STEPS.iter().enumerate().map(row).collect()
});

/// Each step's key in the view, padded to its column, and the frame's "more in" with the palette's
/// key: looked up once while the keys stay as they are, since a frame looking them up searched the
/// keymap once a step.
struct Keys {
    steps: Vec<Option<String>>,
    more: String,
}

fn keys() -> Rc<Keys> {
    keymap::effective::memo(
        |_: &()| true,
        || (),
        || {
            let key = |act: Act| keymap::key_name(&[Scope::Prepare, Scope::Global], act);
            Keys {
                steps: STEPS.iter().map(|s| s.act.and_then(key).map(|k| format!("{k:<KEY$}"))).collect(),
                more: key(Act::Palette).map(|k| format!(" more in {k} ")).unwrap_or_default(),
            }
        },
    )
}

/// Whether this view is where `act` lives.
pub fn holds(act: Act) -> bool {
    jobs().any(|a| a == act)
}

/// The steps' jobs, in the view's order.
pub fn jobs() -> impl Iterator<Item = Act> {
    STEPS.iter().filter_map(|s| s.act)
}

/// `act`'s letter in the actions menus, when it's a step.
pub fn letter(act: Act) -> Option<char> {
    STEPS.iter().find(|s| s.act == Some(act)).map(|s| s.letter)
}

pub fn len() -> usize {
    STEPS.len()
}

/// Tab: the first step of the next group (shift-tab: of the one before), round to the first.
pub fn next_group(app: &mut App, back: bool) {
    let at = app.prepare.selected().unwrap_or(0).min(STEPS.len() - 1);
    let starts: Vec<usize> = (0..STEPS.len()).filter(|&i| i == 0 || STEPS[i - 1].group != STEPS[i].group).collect();
    let here = starts.iter().rposition(|&s| s <= at).unwrap_or(0);
    let to = if back { (here + starts.len() - 1) % starts.len() } else { (here + 1) % starts.len() };
    app.prepare.select(Some(starts[to]));
}

/// Enter: run the step selected.
pub fn run(app: &mut App) {
    let Some(step) = app.prepare.selected().and_then(|i| STEPS.get(i)) else { return };
    match step.act {
        Some(act) => app.perform(act, None),
        None => app.pick_tonight(),
    }
}

/// Each step's state as last worked out, and the drive and look it was worked out for. A frame
/// reads it, and works it out again only when the drive open or the look has changed, or when
/// what it's made from says it changed ([`States::forget`]): the drives' status, the drive list,
/// the last check, the last change.
#[derive(Default)]
pub struct States {
    made_for: Option<(Option<PathBuf>, theme::Look)>,
    spans: Vec<Vec<Span<'static>>>,
    /// Each step's help as last clipped (see [`Clipped`]).
    clipped: Vec<Clipped>,
    /// The list's line the last frame put the cursor on, for [`turn_page`].
    cursor: Option<usize>,
}

/// What a step does (and why it can't run), the room it had and what of it was shown. Clipping
/// measures the text again for each character it keeps, so a frame clips it again only when the
/// text or its room has changed.
#[derive(Default)]
struct Clipped {
    help: String,
    room: usize,
    shown: String,
}

impl Clipped {
    fn of(&mut self, help: &str, room: usize) -> String {
        if self.help != help || self.room != room {
            *self = Clipped { help: help.to_string(), room, shown: clip(help, room) };
        }
        self.shown.clone()
    }
}

impl States {
    /// Work the states out again for the next frame.
    pub fn forget(&mut self) {
        self.made_for = None;
    }
}

/// Each step's state for the drive open now, worked out only when it has to be.
fn refresh(app: &mut App) {
    let root = app.loaded.as_ref().map(|l| l.root());
    let look = theme::look();
    let made = app.prepare_states.made_for.as_ref().is_some_and(|(r, l)| r.as_deref() == root && *l == look);
    if made {
        return;
    }
    let state = |s: &Step, r: &Path| run::state(app, s.act).unwrap_or_else(|| (s.state)(app, r));
    let spans = STEPS.iter().map(|s| root.map_or_else(Vec::new, |r| state(s, r))).collect();
    app.prepare_states.made_for = Some((root.map(Path::to_path_buf), look));
    app.prepare_states.spans = spans;
}

/// Each step's lines in a pane `width` columns wide: its name, key and state (as `states` has it),
/// and what it does beside them (clipped as `clipped` last had it), or under them below [`WIDE`]
/// columns.
fn rows<'s>(
    app: &App,
    states: &'s [Vec<Span<'static>>],
    clipped: &mut Vec<Clipped>,
    keys: &'s Keys,
    width: u16,
) -> Vec<Text<'s>> {
    clipped.resize_with(STEPS.len(), Clipped::default);
    let room = width.saturating_sub(3) as usize;
    let state_w = states.iter().map(|s| s.iter().map(Span::width).sum::<usize>()).max().unwrap_or(0);
    let (heading, key_style) = (bold(theme::current().dim), theme::key());
    // The step a run has under way turns its spinner each frame.
    let running = app.set_run.as_ref().and_then(run::SetRun::running);
    let turning = STEPS.iter().position(|s| running.is_some() && run::kind(s.act) == running);
    let state_of = |i: usize| {
        let turns = Some(i) == turning;
        let kept = states.get(i).filter(|_| !turns).into_iter().flatten();
        kept.map(|s| Span::styled(s.content.as_ref(), s.style)).chain(turns.then(|| run::running(app)))
    };
    STEPS
        .iter()
        .zip(&*ROWS)
        .enumerate()
        .map(|(i, (step, row))| {
            let why = step.act.and_then(|act| app.unavailable(act));
            let (style, help) = match &why {
                Some(why) => (faint(), Cow::Owned(format!("{why} · {}", row.about))),
                None => (text(), Cow::Borrowed(row.about)),
            };
            let mut line = vec![
                Span::styled(row.group.as_str(), heading),
                Span::styled(row.label.as_str(), style),
                Span::raw(pad(GAP)),
                keys.steps[i].as_deref().map_or(Span::raw(pad(KEY)), |k| Span::styled(k, key_style)),
            ];
            let used = GROUP + row.width + GAP + KEY;
            let help_style = if why.is_some() { faint() } else { dim() };
            if width >= WIDE {
                let shown: usize = state_of(i).map(|s| s.width()).sum();
                line.extend(state_of(i));
                // A screen reader skips the padding: the dot keeps the state apart from what follows.
                if state_w > 0 {
                    line.push(Span::raw(pad(state_w - shown)));
                    line.push(Span::styled(if shown > 0 { " · " } else { pad(3) }, faint()));
                }
                let rest = room.saturating_sub(used + state_w + if state_w > 0 { 3 } else { 0 });
                line.push(Span::styled(clipped[i].of(&help, rest), help_style));
                return Text::from(Line::from(line));
            }
            line.extend(fit(state_of(i).collect(), room.saturating_sub(used)));
            let mut lines = vec![Line::from(line)];
            let wrapped = wrap_text(&help, room.saturating_sub(GROUP + 1));
            lines.extend(
                wrapped.into_iter().map(|l| Line::from(vec![Span::raw(pad(GROUP)), Span::styled(l, help_style)])),
            );
            Text::from(lines)
        })
        .collect()
}

/// The Done line (see [`done`]) wrapped to a pane `width` columns wide inside, lined up with the
/// steps' text.
fn done_lines(app: &App, width: u16) -> Vec<String> {
    let room = usize::from(width).saturating_sub(icons::SELECTED.get().width());
    app.done.as_ref().map(|d| wrap_text(&d.said, room)).unwrap_or_default()
}

/// The lines the steps have in a pane `height` lines high inside: all of them, less the Done
/// line's and one above it.
fn room(height: u16, done: &[String]) -> usize {
    let below = if done.is_empty() { 0 } else { done.len() + 1 };
    usize::from(height).saturating_sub(below)
}

/// The step drawn at `line` of the list (0 its first line inside the frame), as scrolled now.
pub fn row_at(app: &App, line: usize) -> Option<usize> {
    // Not the Done line, nor what it hides.
    let done = done_lines(app, app.areas.prepare.width.saturating_sub(2));
    if !done.is_empty() && line >= room(app.areas.prepare.height.saturating_sub(2), &done) {
        return None;
    }
    let keys = keys();
    // Only the rows' heights count here, which clipping leaves as they are.
    let rows = rows(app, &app.prepare_states.spans, &mut Vec::new(), &keys, app.areas.prepare.width);
    let mut top = 0;
    for (i, row) in rows.iter().enumerate().skip(app.prepare.offset()) {
        top += row.height();
        if line < top {
            return Some(i);
        }
    }
    None
}

pub fn draw(f: &mut Frame, app: &mut App, area: Rect) {
    app.areas.prepare = area;
    let drive = app.loaded.as_ref().map(|l| l.root().to_path_buf()).map(|r| app.drive_label(&r));
    let on = match drive {
        Some(d) => Span::styled(format!(" on {d} "), dim()),
        None => Span::styled(" no drive open ", faint()),
    };
    let keys = keys();
    refresh(app);
    let mut states = std::mem::take(&mut app.prepare_states);
    let rows = rows(app, &states.spans, &mut states.clipped, &keys, area.width);
    let heights: Vec<usize> = rows.iter().map(Text::height).collect();
    let items: Vec<ListItem> = rows.into_iter().map(ListItem::new).collect();
    let frame = block(pane_title("Prepare", true), true)
        .title_top(Line::from(on).right_aligned())
        // The jobs that need the Library's search or list are in the commands.
        .title_bottom(Line::styled(keys.more.as_str(), faint()).right_aligned());
    let inner = frame.inner(area);
    let done = done_lines(app, inner.width);
    let steps = Rect { height: room(inner.height, &done) as u16, ..inner };
    turn_page(&mut app.prepare, &heights, usize::from(steps.height), states.cursor);
    let list = List::new(items)
        .highlight_style(theme::selected())
        .highlight_symbol(Span::styled(icons::SELECTED.get(), fg(theme::current().accent)));
    f.render_widget(frame, area);
    f.render_stateful_widget(list, steps, &mut app.prepare);
    app.prepare_states = states;
    if !done.is_empty() {
        // Under the steps shown, a line between.
        let shown = heights.iter().skip(app.prepare.offset()).sum::<usize>();
        let y = steps.y + shown.min(usize::from(steps.height)) as u16 + 1;
        let indent = pad(icons::SELECTED.get().width());
        let lines: Vec<Line> =
            done.into_iter().map(|l| Line::from(vec![Span::raw(indent), Span::styled(l, text())])).collect();
        f.render_widget(Paragraph::new(lines), Rect { y, height: inner.bottom().saturating_sub(y), ..inner });
    }
    // The list has scrolled the step selected into view: its first line is where the cursor goes.
    let selected = app.prepare.selected().filter(|&i| i >= app.prepare.offset() && i < heights.len());
    app.areas.focus = selected.and_then(|i| {
        let above: usize = heights[app.prepare.offset()..i].iter().sum();
        let y = steps.y.saturating_add(u16::try_from(above).ok()?);
        (y < steps.bottom()).then_some(Position { x: steps.x, y })
    });
    app.prepare_states.cursor = app.areas.focus.map(|at| usize::from(at.y - inner.y));
}

/// Brings the step selected into view a page at a time: down past the list's bottom it comes in
/// at the top, up past its top at the bottom. ratatui's list scrolls only as far as the step, which
/// keeps each step after the first on the same screen line, so the hidden cursor stays in the same
/// cell and VoiceOver in Terminal, which reads a line when the cursor moves to it, says nothing.
/// Nor may the page put the step on the line the cursor was on (`was`) or leave that line empty,
/// as the last page can: VoiceOver then reads out the text wiped from under it. The fullest page
/// that avoids both is taken instead.
fn turn_page(state: &mut ListState, heights: &[usize], room: usize, was: Option<usize>) {
    let Some(i) = state.selected().filter(|&i| i < heights.len()) else { return };
    let height = |from: usize| heights[from..=i].iter().sum::<usize>();
    let fullest = (0..i).find(|&top| height(top) <= room).unwrap_or(i);
    let turned = if i < state.offset() {
        fullest
    } else if height(state.offset()) > room {
        i
    } else {
        return;
    };
    // On the page from `top`: the line the step selected starts on, and how many lines it fills.
    let line = |top: usize| heights[top..i].iter().sum::<usize>();
    let filled = |top: usize| {
        let sums = heights[top..].iter().scan(0, |sum, h| {
            *sum += h;
            Some(*sum)
        });
        sums.take_while(|&s| s <= room).last().unwrap_or(0)
    };
    let moves = |&top: &usize| was.is_none_or(|w| line(top) != w && w < filled(top));
    *state.offset_mut() = std::iter::once(turned).chain(fullest..=i).find(moves).unwrap_or(turned);
}

#[cfg(test)]
mod tests;
