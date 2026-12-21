use chrono::NaiveDate;
use serde_json::json;

use super::*;

fn event(name: &str, starts: &str, rkey: &str) -> Fetched {
    let uri = format!("at://did:plc:dj/community.lexicon.calendar.event/{rkey}");
    Fetched { uri, cid: "bafy".into(), value: json!({ "name": name, "startsAt": starts }) }
}

fn set_on(day: &str) -> Set {
    Set { date: day.parse().unwrap(), ..Default::default() }
}

#[test]
fn a_set_matches_the_event_on_its_day_or_the_night_before() {
    let events = [
        event("Friday", "2026-10-02T22:00:00+01:00", "fri"),
        event("Saturday", "2026-10-03T21:00:00+01:00", "sat"),
        event("Next week", "2026-10-10T21:00:00+01:00", "next"),
    ];
    let names = |set: &Set| matching(set, &events).into_iter().map(|m| m.name).collect::<Vec<_>>();
    assert_eq!(names(&set_on("2026-10-03")), ["Saturday", "Friday"], "its own day first");
    assert_eq!(names(&set_on("2026-10-11")), ["Next week"]);
    assert!(names(&set_on("2026-10-05")).is_empty());
    let m = &matching(&set_on("2026-10-10"), &events)[0];
    assert_eq!(m.date, NaiveDate::from_ymd_opt(2026, 10, 10).unwrap());
    assert_eq!(m.event, "at://did:plc:dj/community.lexicon.calendar.event/next");
}

#[test]
fn cancelled_events_and_events_without_a_start_never_match() {
    let mut cancelled = event("Off", "2026-10-03T21:00:00Z", "off");
    cancelled.value["status"] = json!("community.lexicon.calendar.event#cancelled");
    let mut unscheduled = event("Some night", "", "tbd");
    unscheduled.value.as_object_mut().unwrap().remove("startsAt");
    assert!(matching(&set_on("2026-10-03"), &[cancelled, unscheduled]).is_empty());
}

#[test]
fn an_event_without_a_name_is_still_suggested() {
    let mut unnamed = event("", "2026-10-03T21:00:00Z", "anon");
    unnamed.value.as_object_mut().unwrap().remove("name");
    assert_eq!(matching(&set_on("2026-10-03"), &[unnamed])[0].name, "an event");
}
