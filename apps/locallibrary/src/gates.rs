//! Features behind a flag that's off (publishing, the personal space) are left out of what lists
//! commands, and say so in one line when they're run anyway (taking down what was published always
//! runs). Listing reads the flags as the vault's cache last knew them, never asking the website
//! ([`flags::known_on`]); running one checks its flag as every check does, so a flag turned on is
//! seen there first and listed from then on.

use std::path::Path;

use clap::parser::ValueSource;
use clap::{ArgMatches, Command};
use locallibrary::flags::{self, keys};

/// A feature behind a flag.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Gate {
    pub flag: &'static str,
    /// What isn't available yet, worded as the library's own check words it, so a refusal reads the
    /// same wherever it's caught.
    pub feature: &'static str,
}

pub const PUBLISHING: Gate = Gate { flag: keys::ATMOSPHERE_PUBLISHING, feature: "publishing to an Atmosphere account" };
pub const PERSONAL_SPACE: Gate = Gate { flag: keys::ATMOSPHERE_PERSONAL_SPACE, feature: "your personal space" };
/// The personal space's flag, for sharing a set (as `personal_space::share` words it).
pub const SHARING: Gate = Gate { flag: keys::ATMOSPHERE_PERSONAL_SPACE, feature: "sharing sets with your managers" };

impl Gate {
    /// Refused unless its flag is on, checked as every flag check is: "publishing to an Atmosphere
    /// account isn't available yet".
    pub fn require(self, root: &Path) -> locallibrary::Result<()> {
        flags::require(root, self.flag, self.feature)
    }
}

/// The flags that were on, as the vault's cache last knew them.
#[derive(Debug, Clone, Default)]
pub struct Known(Vec<&'static str>);

impl Known {
    pub fn read(root: &Path) -> Known {
        Known(flags::known_on(root))
    }

    pub fn on(&self, gate: Gate) -> bool {
        self.0.contains(&gate.flag)
    }
}

/// What a flag holds back on the command line, and what running it anyway does.
struct Held {
    path: &'static [&'static str],
    reach: Reach,
    gate: Gate,
}

#[derive(Clone, Copy)]
enum Reach {
    /// The command is hidden, and running it is refused.
    Command,
    /// The command is hidden but still runs, so what was published can always come down.
    TakeDown,
    /// Only these arguments are hidden, and refused when given.
    Args(&'static [&'static str]),
    /// The command stays listed, as this argument sends it to a plugin's destination, which checks the
    /// flag itself where it needs one. Without the argument it's refused.
    Unless(&'static str),
}

/// Everything on the command line behind a flag. A command missing from this build (no account)
/// is passed over, by [`hide`] and [`require`] both.
const HELD: &[Held] = &[
    Held { path: &["profile", "publish"], reach: Reach::Command, gate: PUBLISHING },
    Held { path: &["profile", "unpublish"], reach: Reach::TakeDown, gate: PUBLISHING },
    // `--to` hands the set to a plugin's destination (YouTube, Mixcloud, SoundCloud, the Internet
    // Archive, plyr.fm, or the atmosphere plugin's recording). One that writes to an Atmosphere
    // account checks the publishing flag in its own plan (plugin/destinations/publish.rs).
    Held { path: &["sets", "publish"], reach: Reach::Unless("to"), gate: PUBLISHING },
    Held { path: &["settings", "publish"], reach: Reach::Command, gate: PUBLISHING },
    Held { path: &["settings", "unpublish"], reach: Reach::TakeDown, gate: PUBLISHING },
    Held { path: &["settings", "import"], reach: Reach::Args(&["from_handle", "from_account"]), gate: PUBLISHING },
    Held { path: &["playlist", "publish"], reach: Reach::Command, gate: PUBLISHING },
    Held { path: &["playlist", "unpublish"], reach: Reach::TakeDown, gate: PUBLISHING },
    Held { path: &["personal-space"], reach: Reach::Command, gate: PERSONAL_SPACE },
    Held { path: &["sets", "share"], reach: Reach::Command, gate: SHARING },
];

/// Hide what's behind a flag that's off, as `known` has them, from help and completions.
pub fn hide(cmd: &mut Command, known: &Known) {
    for held in HELD.iter().filter(|h| !known.on(h.gate) && !matches!(h.reach, Reach::Unless(_))) {
        let Some(c) = held.path.iter().try_fold(&mut *cmd, |c, name| c.find_subcommand_mut(name)) else { continue };
        let Reach::Args(args) = held.reach else {
            *c = std::mem::take(c).hide(true);
            continue;
        };
        let here: Vec<&str> = args.iter().copied().filter(|id| c.get_arguments().any(|a| a.get_id() == *id)).collect();
        for id in here {
            *c = std::mem::take(c).mut_arg(id, |a| a.hide(true));
        }
    }
}

/// Refused when the command line `matches` reaches for something behind a flag that's off for the
/// vault at `root`, before anything runs.
pub fn require<'a>(matches: &'a ArgMatches, root: &Path) -> locallibrary::Result<()> {
    for held in HELD {
        // By the name run, not `subcommand_matches`: in a build without it, that asks of a command
        // that isn't there, which clap's debug checks refuse.
        let sub = |m: &'a ArgMatches, name: &&str| m.subcommand().filter(|(n, _)| n == name).map(|(_, m)| m);
        let Some(m) = held.path.iter().try_fold(matches, sub) else { continue };
        let given = |id: &&str| m.ids().any(|i| i == *id) && m.value_source(id) == Some(ValueSource::CommandLine);
        let reached = match held.reach {
            Reach::Command => true,
            Reach::TakeDown => false,
            Reach::Args(args) => args.iter().any(given),
            Reach::Unless(arg) => !given(&arg),
        };
        if reached {
            held.gate.require(root)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests;
