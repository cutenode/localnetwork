//! Commands as someone types them, for the messages that name one to run.

/// A shell word: as it is when nothing in it means anything to a shell, else in double quotes.
/// Double quotes still expand `$` and backticks (and `!` in an interactive bash), so a word with
/// any of those, `\` or `"` goes in single quotes, each `'` in it as `'\''`.
pub fn word(s: &str) -> String {
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "/._-:@+".contains(c)) {
        s.to_string()
    } else if !s.contains(['$', '`', '!', '\\', '"']) {
        format!("\"{s}\"")
    } else {
        format!("'{}'", s.replace('\'', r"'\''"))
    }
}

/// `locallibrary` run with `args`, each a [`word`].
pub fn locallibrary(args: &[&str]) -> String {
    std::iter::once("locallibrary".to_string()).chain(args.iter().map(|a| word(a))).collect::<Vec<_>>().join(" ")
}
