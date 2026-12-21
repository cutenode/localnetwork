//! Which event a set was played at: the DJ's shows on Local Network (`computer.localnetwork.show`,
//! each naming the `community.lexicon.calendar.event` that holds its name and times) on the set's
//! day, or the day before for a set that ran past midnight. Publishing suggests the event when one
//! fits, and the DJ links it (`sets edit --event`); nothing links it by itself.

use chrono::{Days, NaiveDate};
use schemars::JsonSchema;
use serde::Serialize;

use super::Set;
use crate::atmosphere::directory::Fetched;

/// The record type of a show the DJ announced.
pub const SHOW: &str = "computer.localnetwork.show";

/// The record type of the event a show announces.
pub const CALENDAR_EVENT: &str = "community.lexicon.calendar.event";

/// An event a set may have been played at.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, JsonSchema)]
pub struct EventMatch {
    /// The `community.lexicon.calendar.event` the show copies: what `sets edit --event` takes.
    pub event: String,
    pub name: String,
    /// The day it starts, at the venue.
    pub date: NaiveDate,
}

/// The calendar events of `events` (as the directory has them) that `set` may have been played
/// at: starting on its day or the day before, not cancelled, the latest first so the set's own day
/// comes first.
pub fn matching(set: &Set, events: &[Fetched]) -> Vec<EventMatch> {
    let days = [Some(set.date), set.date.checked_sub_days(Days::new(1))];
    let mut found: Vec<EventMatch> = events
        .iter()
        .filter(|e| !e.value["status"].as_str().is_some_and(|st| st.ends_with("#cancelled")))
        .filter_map(|e| {
            // An event's start carries the venue's offset, so its first ten characters are the day there.
            let date = NaiveDate::parse_from_str(e.value["startsAt"].as_str()?.get(..10)?, "%Y-%m-%d").ok()?;
            let name = e.value["name"].as_str().unwrap_or("an event").to_string();
            days.contains(&Some(date)).then(|| EventMatch { event: e.uri.clone(), name, date })
        })
        .collect();
    found.sort_by_key(|m| std::cmp::Reverse(m.date));
    found
}

#[cfg(test)]
mod tests;
