//! Text from outside (a drive, the store, an import, a plugin) as it can be shown on a terminal.

use std::borrow::Cow;

/// `line` without terminal escape sequences or other control characters, which would draw on a
/// terminal UI's screen: a newline, a carriage return or a tab is a space.
pub fn printable(line: &str) -> Cow<'_, str> {
    shown(line, false)
}

/// [`printable`] for text drawn as the lines it has (a text view's): its newlines are kept, and
/// carriage returns left out.
pub(crate) fn printable_lines(text: &str) -> Cow<'_, str> {
    shown(text, true)
}

/// [`printable`], or with `lines` [`printable_lines`]. Text with no control character is given
/// back as it is, without a copy: tables print thousands of cells, nearly all of them plain.
fn shown(line: &str, lines: bool) -> Cow<'_, str> {
    // Every control character is a byte under 0x20, 0x7f, or U+0080 to U+009F, which UTF-8
    // starts with 0xc2. That byte starts other characters too (`£`, `°`), which are copied as
    // they are.
    if !line.bytes().any(|b| b < 0x20 || b == 0x7f || b == 0xc2) {
        return Cow::Borrowed(line);
    }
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
    Cow::Owned(out)
}
