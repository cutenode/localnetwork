//! Commands as someone types them, for the messages that name one to run.

/// A shell word for the shell this runs from: PowerShell (or cmd) on Windows, else a POSIX one.
pub fn word(s: &str) -> String {
    if cfg!(windows) { powershell(s) } else { posix(s) }
}

/// `locallibrary` run with `args`, each a [`word`].
pub fn locallibrary(args: &[&str]) -> String {
    std::iter::once("locallibrary".to_string()).chain(args.iter().map(|a| word(a))).collect::<Vec<_>>().join(" ")
}

/// Whether `s` is only letters, digits, `/._-:+` and `also`, which a shell reads as they are.
fn plain(s: &str, also: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "/._-:+".contains(c) || also.contains(c))
}

/// As it is when nothing in it means anything to a POSIX shell, else in double quotes.
/// Double quotes still expand `$` and backticks (and `!` in an interactive bash), so a word with
/// any of those, `\` or `"` goes in single quotes, each `'` in it as `'\''`.
fn posix(s: &str) -> String {
    if plain(s, "@") {
        s.to_string()
    } else if !s.contains(['$', '`', '!', '\\', '"']) {
        format!("\"{s}\"")
    } else {
        format!("'{}'", s.replace('\'', r"'\''"))
    }
}

/// As it is when nothing in it means anything to PowerShell or cmd (a Windows path's `\` among
/// them, but not a leading `@`, which PowerShell splats), else in double quotes, which both read.
/// PowerShell's double quotes expand `$` and backticks and end at curly double quotes too, and
/// cmd's expand `%`, so a word with any of those or `"` goes in PowerShell's single quotes.
fn powershell(s: &str) -> String {
    if plain(s, "\\") {
        s.to_string()
    } else if !s.contains(['$', '`', '%', '"', '\u{201c}', '\u{201d}', '\u{201e}']) {
        format!("\"{s}\"")
    } else {
        loclib_format::windows::quote(s)
    }
}

#[cfg(test)]
mod tests;
