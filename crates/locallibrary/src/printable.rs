//! Text from outside (a drive, the store, an import, a plugin) as it can be shown on a terminal.

/// `line` without terminal escape sequences or other control characters, which would draw on a
/// terminal UI's screen: a newline, a carriage return or a tab is a space.
pub fn printable(line: &str) -> String {
    shown(line, false)
}

/// [`printable`] for text drawn as the lines it has (a text view's): its newlines are kept, and
/// carriage returns left out.
pub(crate) fn printable_lines(text: &str) -> String {
    shown(text, true)
}

/// [`printable`], or with `lines` [`printable_lines`].
fn shown(line: &str, lines: bool) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match c {
            '\u{1b}' => match chars.next() {
                // A control sequence: parameters, then a final character.
                Some('[') => {
                    let _ = chars.by_ref().find(|c| ('@'..='~').contains(c));
                }
                // A string (an OSC title, a hyperlink...), up to BEL or ESC \. The backslash is
                // part of the end only after ESC: after BEL it's text.
                Some(']' | 'P' | 'X' | '^' | '_') => {
                    let end = chars.by_ref().find(|c| matches!(c, '\u{7}' | '\u{1b}'));
                    if end == Some('\u{1b}') && chars.as_str().starts_with('\\') {
                        chars.next();
                    }
                }
                // Two characters.
                _ => {}
            },
            '\n' if lines => out.push('\n'),
            '\r' if lines => {}
            '\n' | '\r' | '\t' => out.push(' '),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}
