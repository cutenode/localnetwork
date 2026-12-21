//! A plugin wanting more of an account it has access to (`accounts/ensure`), asked about in the
//! terminal a command runs in, with its progress bar out of the way: allowing it, or signing in
//! again to in the browser, when the account wasn't given what it asks. And a plugin writing a record in the Atmosphere account
//! (`atmosphere/put_record`): the record is shown, then the user asked (`--yes` answers).

use locallibrary::plugin::{AccessQuestion, AskAccess, RecordWrite};

use crate::browser;
use crate::output::{Drawing, Output, dim};

/// Asks on stderr, reading the answer from the terminal.
pub struct Terminal {
    pub out: Output,
    pub drawing: Drawing,
    /// Whether a plugin wanting more of an account is asked about: not with `--yes` or without a
    /// terminal, which only answer whether a record is written.
    pub asks_access: bool,
}

/// What `q`'s plugin wants, and why. The account is named by its type's name, as the plugin's
/// manifest asks for it, not the title the account plugin's manifest gives that type: CodeQL's
/// `rust/cleartext-logging` takes anything read from an account type for sensitive.
pub fn wants(q: &AccessQuestion) -> String {
    let a = &q.access;
    let (titles, why) = (q.titles.join(", "), q.why.join("; "));
    format!("{} wants to {titles} with the {} account {} ({why})", q.plugin, a.kind, a.name)
}

impl AskAccess for Terminal {
    fn allow(&self, q: &AccessQuestion) -> Option<bool> {
        if !self.asks_access {
            return None;
        }
        let allow = if q.sign_in { "Sign in again to allow it?" } else { "Allow it?" };
        Some(self.drawing.suspend(|| self.out.confirm(&format!("{}. {allow}", wants(q)))))
    }

    fn sign_in(&self, url: &str) {
        self.drawing.suspend(|| {
            browser::open(url, true);
            eprintln!("{}", dim("Waiting for you to approve (Ctrl-C stops)…"));
        });
    }

    fn write_record(&self, write: &RecordWrite) -> Option<bool> {
        Some(self.drawing.suspend(|| {
            eprintln!("{}", write.shown());
            // On stdout, as it names the account; the question on stderr doesn't.
            if !self.out.json {
                say!("{}.", write.summary());
            }
            self.out.confirm("Write it?")
        }))
    }
}
