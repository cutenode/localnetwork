use chrono::NaiveDate;
use serde_json::json;

use super::*;

fn show(name: &str, starts: &str, event: &str) -> Value {
    json!({ "name": name, "startsAt": starts, "event": { "uri": event, "cid": "bafy" } })
}

fn set_on(day: &str) -> Set {
    Set { date: day.parse().unwrap(), ..Default::default() }
}

#[test]
fn a_set_matches_the_show_on_its_day_or_the_night_before() {
    let shows = [
        show("Friday", "2026-10-02T22:00:00+01:00", "at://did:plc:dj/community.lexicon.calendar.event/fri"),
        show("Saturday", "2026-10-03T21:00:00+01:00", "at://did:plc:dj/community.lexicon.calendar.event/sat"),
        show("Next week", "2026-10-10T21:00:00+01:00", "at://did:plc:dj/community.lexicon.calendar.event/next"),
    ];
    let names = |set: &Set| matching(set, &shows).into_iter().map(|m| m.name).collect::<Vec<_>>();
    assert_eq!(names(&set_on("2026-10-03")), ["Saturday", "Friday"], "its own day first");
    assert_eq!(names(&set_on("2026-10-11")), ["Next week"]);
    assert!(names(&set_on("2026-10-05")).is_empty());
    let m = &matching(&set_on("2026-10-10"), &shows)[0];
    assert_eq!(m.date, NaiveDate::from_ymd_opt(2026, 10, 10).unwrap());
    assert_eq!(m.event, "at://did:plc:dj/community.lexicon.calendar.event/next");
}

#[test]
fn cancelled_shows_and_shows_without_an_event_never_match() {
    let mut cancelled = show("Off", "2026-10-03T21:00:00Z", "at://did:plc:dj/community.lexicon.calendar.event/off");
    cancelled["status"] = json!("community.lexicon.calendar.event#cancelled");
    let unlinked = json!({ "name": "Own night", "startsAt": "2026-10-03T21:00:00Z" });
    assert!(matching(&set_on("2026-10-03"), &[cancelled, unlinked]).is_empty());
}

/// An event the DJ and a co-manager both announced is suggested once, even with another show on
/// the same day between the two copies.
#[test]
fn an_event_announced_twice_is_suggested_once() {
    let shared = "at://did:plc:dj/community.lexicon.calendar.event/sat";
    let shows = [
        show("Saturday", "2026-10-03T21:00:00+01:00", shared),
        show("Afterparty", "2026-10-03T23:00:00+01:00", "at://did:plc:dj/community.lexicon.calendar.event/after"),
        show("Saturday", "2026-10-03T21:00:00+01:00", shared),
    ];
    let names: Vec<_> = matching(&set_on("2026-10-03"), &shows).into_iter().map(|m| m.name).collect();
    assert_eq!(names, ["Saturday", "Afterparty"]);
}
