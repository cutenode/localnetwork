//! A key as `keybinds.json` and the keybinds record spell it, the same on every platform.

use std::fmt;

/// A key that has a name rather than being the character it types.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Named {
    Space,
    Enter,
    Tab,
    Backspace,
    Delete,
    Insert,
    Home,
    End,
    PageUp,
    PageDown,
    Up,
    Down,
    Left,
    Right,
}

impl Named {
    pub const ALL: [Named; 14] = [
        Named::Space,
        Named::Enter,
        Named::Tab,
        Named::Backspace,
        Named::Delete,
        Named::Insert,
        Named::Home,
        Named::End,
        Named::PageUp,
        Named::PageDown,
        Named::Up,
        Named::Down,
        Named::Left,
        Named::Right,
    ];

    /// How it's spelled.
    pub fn name(self) -> &'static str {
        match self {
            Named::Space => "space",
            Named::Enter => "enter",
            Named::Tab => "tab",
            Named::Backspace => "backspace",
            Named::Delete => "delete",
            Named::Insert => "insert",
            Named::Home => "home",
            Named::End => "end",
            Named::PageUp => "pageup",
            Named::PageDown => "pagedown",
            Named::Up => "up",
            Named::Down => "down",
            Named::Left => "left",
            Named::Right => "right",
        }
    }

    fn parse(s: &str) -> Option<Named> {
        Named::ALL.into_iter().find(|n| n.name() == s)
    }
}

/// One key, as it's pressed. No sequences: a list of keys can't tell them from one key after another.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Key {
    /// One character as typed: `a`, `A` (shift and the letter), `%`, `é`.
    Char(char),
    Named(Named),
    /// `shift-` and a named key: `shift-tab`, `shift-up`.
    Shift(Named),
    /// `ctrl-` and a lowercase letter.
    Ctrl(char),
    /// `mod-` and a lowercase letter: cmd on macOS where the terminal reports it, ctrl otherwise.
    /// `mod-,` is spelled only to be refused, as cmd-comma.
    Mod(char),
    /// `alt-` and a lowercase letter: option on macOS.
    Alt(char),
    /// `f1` to `f12`.
    F(u8),
}

const SPELLINGS: &str =
    "one character, a key's name (enter, pageup, f5), shift- and a name, or ctrl-, mod- or alt- and a letter";

impl Key {
    /// `s` as a key: as [`Key`]'s `Display` writes it, around any blanks, with names in any case
    /// and `+` for `-` after a modifier (`ctrl+q`, as plugins' `keys.<name>` settings had them). Why
    /// not, when it isn't one or is [`Key::reserved`].
    pub fn parse(s: &str) -> Result<Key, String> {
        let s = s.trim();
        let lower = s.to_lowercase();
        let mut chars = s.chars();
        let one = chars.next().filter(|_| chars.next().is_none());
        // A modifier and a lowercase letter (or the comma, for mod-), as `make` spells it.
        let held = |name: &str, make: fn(char) -> Key| {
            let rest = lower.strip_prefix(name)?.strip_prefix(['-', '+'])?;
            let mut chars = rest.chars();
            let c = chars.next().filter(|_| chars.next().is_none())?;
            (c.is_ascii_lowercase() || (c == ',' && name == "mod")).then(|| make(c))
        };
        let modified = held("ctrl", Key::Ctrl).or_else(|| held("mod", Key::Mod)).or_else(|| held("alt", Key::Alt));
        let f = lower.strip_prefix('f').and_then(|n| n.parse::<u8>().ok()).filter(|n| (1..=12).contains(n));
        let key = match (one, modified, f) {
            (Some(c), ..) if !c.is_whitespace() && !c.is_control() => Key::Char(c),
            (_, Some(key), _) => key,
            (_, _, Some(n)) if lower == format!("f{n}") => Key::F(n),
            _ => match (Named::parse(&lower), lower.strip_prefix("shift-").and_then(Named::parse)) {
                (Some(n), _) => Key::Named(n),
                (_, Some(n)) => Key::Shift(n),
                _ if lower == "esc" || lower == "escape" => return Err("esc always closes".into()),
                _ => return Err(format!("{s:?} isn't a key: {SPELLINGS}")),
            },
        };
        match key.reserved() {
            Some(why) => Err(why.into()),
            None => Ok(key),
        }
    }

    /// Why no action can have this key, when none can: the player's fixed keys, the ones a terminal
    /// sends as another key, and the terminal apps' own cmd shortcuts.
    pub fn reserved(&self) -> Option<&'static str> {
        match self {
            Key::Ctrl('c') => Some("ctrl-c always quits"),
            Key::Char('?') => Some("? always opens the help"),
            Key::Char(':') => Some(": always opens the commands"),
            Key::Ctrl('h') => Some("terminals send ctrl-h as backspace"),
            Key::Ctrl('i') => Some("terminals send ctrl-i as tab"),
            Key::Ctrl('m') => Some("terminals send ctrl-m as enter"),
            // What the terminal apps keep for themselves on macOS.
            Key::Mod('c') => Some("cmd-c is the terminal's copy"),
            Key::Mod('v') => Some("cmd-v is the terminal's paste"),
            Key::Mod('q') => Some("cmd-q quits the terminal"),
            Key::Mod('w') => Some("cmd-w closes the terminal's window"),
            Key::Mod('t') => Some("cmd-t opens a terminal tab"),
            Key::Mod('n') => Some("cmd-n opens a terminal window"),
            Key::Mod('h') => Some("cmd-h hides the terminal"),
            Key::Mod('m') => Some("cmd-m minimizes the terminal"),
            Key::Mod(',') => Some("cmd-comma opens the terminal's settings"),
            _ => None,
        }
    }
}

impl fmt::Display for Key {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Key::Char(c) => write!(f, "{c}"),
            Key::Named(n) => f.write_str(n.name()),
            Key::Shift(n) => write!(f, "shift-{}", n.name()),
            Key::Ctrl(c) => write!(f, "ctrl-{c}"),
            Key::Mod(c) => write!(f, "mod-{c}"),
            Key::Alt(c) => write!(f, "alt-{c}"),
            Key::F(n) => write!(f, "f{n}"),
        }
    }
}
