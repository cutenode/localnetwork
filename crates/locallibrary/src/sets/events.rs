//! Which event a set was played at: the DJ's shows on Local Network (`computer.localnetwork.show`,
//! each a copy of a `community.lexicon.calendar.event`) on the set's day, or the day before for a
//! set that ran past midnight. Publishing suggests the event when one fits, and the DJ links it
//! (`sets edit --event`); nothing links it by itself.

use chrono::{Days, NaiveDate};
use schemars::JsonSchema;
use serde::Serialize;
use serde_json::Value;

use super::Set;

/// The record type of a show the DJ announced.
pub const SHOW: &str = "computer.localnetwork.show";

/// An event a set may have been played at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct EventMatch {
    /// The `community.lexicon.calendar.event` the show copies: what `sets edit --event` takes.
    pub event: String,
    pub name: String,
    /// The day it starts, at the venue.
    pub date: NaiveDate,
}

/// The events of `shows` (show records, as the directory has them) that `set` may have been
/// played at: starting on its day or the day before, not cancelled, each event once, the latest first
/// so the set's own day comes first.
pub fn matching(set: &Set, shows: &[Value]) -> Vec<EventMatch> {
    let days = [Some(set.date), set.date.checked_sub_days(Days::new(1))];
    let mut found: Vec<EventMatch> = shows
        .iter()
        .filter(|s| !s["status"].as_str().is_some_and(|st| st.ends_with("#cancelled")))
        .filter_map(|s| {
            // A show's start carries the venue's offset, so its first ten characters are the day there.
            let date = NaiveDate::parse_from_str(s["startsAt"].as_str()?.get(..10)?, "%Y-%m-%d").ok()?;
            let event = s["event"]["uri"].as_str()?.to_string();
            let name = s["name"].as_str().unwrap_or("an event").to_string();
            days.contains(&Some(date)).then_some(EventMatch { event, name, date })
        })
        .collect();
    found.sort_by_key(|m| std::cmp::Reverse(m.date));
    // An event announced twice (by the DJ and a co-manager) is suggested once, wherever the copies sort.
    let mut seen = rustc_hash::FxHashSet::default();
    found.retain(|m| seen.insert(m.event.clone()));
    found
}

#[cfg(test)]
mod tests;
