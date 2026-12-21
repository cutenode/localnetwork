use chrono::{DateTime, Utc};
use hegel::TestCase;
use hegel::generators as gs;
use serde::{Deserialize, Serialize};

use super::*;

#[derive(Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "schemars", derive(schemars::JsonSchema))]
struct Times {
    #[serde(with = "Timestamp")]
    at: DateTime<Utc>,
    #[serde(with = "OptionalTimestamp")]
    maybe: Option<DateTime<Utc>>,
    #[serde(with = "UnixSeconds")]
    mtime: i64,
    #[serde(with = "OptionalUnixSeconds")]
    maybe_mtime: Option<i64>,
}

/// Whether `s` has [`PATTERN`]'s shape: `dddd-dd-ddTdd:dd:dd.dddZ`.
fn one_format(s: &str) -> bool {
    let shape = "dddd-dd-ddTdd:dd:dd.dddZ";
    s.len() == shape.len()
        && s.bytes().zip(shape.bytes()).all(|(c, p)| if p == b'd' { c.is_ascii_digit() } else { c == p })
}

/// An instant from year 0 to 9999, which is what RFC 3339 can write, to the nanosecond.
fn instant(tc: &TestCase) -> DateTime<Utc> {
    let first = DateTime::parse_from_rfc3339("0000-01-01T00:00:00Z").unwrap().timestamp();
    let last = DateTime::parse_from_rfc3339("9999-12-31T23:59:59Z").unwrap().timestamp();
    let secs = tc.draw(gs::integers::<i64>().min_value(first).max_value(last));
    let nanos = tc.draw(gs::integers::<u32>().max_value(999_999_999));
    DateTime::from_timestamp(secs, nanos).unwrap()
}

/// `t` to the millisecond, as writing it keeps it.
fn to_the_millisecond(t: DateTime<Utc>) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(t.timestamp_millis()).unwrap()
}

/// Every instant is written in the one format, and reads back as itself to the millisecond.
#[hegel::test(test_cases = 300)]
fn prop_every_instant_is_written_one_way_and_reads_back(tc: TestCase) {
    let at = instant(&tc);
    let maybe = tc.draw(gs::booleans()).then(|| instant(&tc));
    let mtime = tc.draw(gs::integers::<i64>());
    let maybe_mtime = tc.draw(gs::booleans()).then_some(mtime);
    let times = Times { at, maybe, mtime, maybe_mtime };
    let json = serde_json::to_value(&times).unwrap();
    for field in ["at", "maybe"] {
        if let Some(s) = json[field].as_str() {
            assert!(one_format(s), "{field}: {s}");
        }
    }
    assert_eq!(json["maybe"].is_null(), maybe.is_none(), "{json}");
    assert_eq!((json["mtime"].as_i64(), json["maybe_mtime"].as_i64()), (Some(mtime), maybe_mtime), "{json}");
    let read: Times = serde_json::from_value(json).unwrap();
    let kept = Times { at: to_the_millisecond(at), maybe: maybe.map(to_the_millisecond), mtime, maybe_mtime };
    assert_eq!(read, kept);
}

/// A whole second keeps its three zeros, where chrono's own format leaves the fraction out.
#[test]
fn a_whole_second_is_written_to_the_millisecond() {
    let t = DateTime::from_timestamp(1_797_000_000, 0).unwrap();
    assert_eq!(format(t), "2026-12-11T14:40:00.000Z");
    assert_eq!(serde_json::to_value(t).unwrap(), "2026-12-11T14:40:00Z", "chrono's own, for contrast");
}

/// What another program wrote reads whatever its offset and precision.
#[test]
fn any_rfc_3339_instant_reads() {
    let json = serde_json::json!({
        "at": "2026-12-12T08:20:00.123456789-05:00",
        "maybe": "2026-12-12T13:20:00+00:00",
        "mtime": 0,
        "maybe_mtime": null,
    });
    let read: Times = serde_json::from_value(json).unwrap();
    assert_eq!(format(read.at), "2026-12-12T13:20:00.123Z");
    assert_eq!(read.maybe.map(format).as_deref(), Some("2026-12-12T13:20:00.000Z"));
}

/// An instant another program wrote to the nanosecond reads to the millisecond, so it writes back as
/// the value it read as: a snapshot's id hashes its time.
#[hegel::test(test_cases = 100)]
fn prop_what_is_read_writes_back_as_itself(tc: TestCase) {
    let at = instant(&tc);
    let json = serde_json::json!({
        "at": at.to_rfc3339_opts(chrono::SecondsFormat::Nanos, true),
        "maybe": at.to_rfc3339(),
        "mtime": 0,
        "maybe_mtime": null,
    });
    let read: Times = serde_json::from_value(json).unwrap();
    assert_eq!((read.at, read.maybe), (to_the_millisecond(at), Some(to_the_millisecond(at))));
    let again: Times = serde_json::from_value(serde_json::to_value(&read).unwrap()).unwrap();
    assert_eq!(again, read);
}

#[cfg(feature = "schemars")]
#[test]
fn the_schemas_say_the_format() {
    let s = schemars::schema_for!(Times).to_value();
    let at = &s["$defs"]["Timestamp"];
    assert_eq!((&at["format"], &at["pattern"]), (&"date-time".into(), &PATTERN.into()), "{s}");
    assert_eq!(s["properties"]["maybe"]["anyOf"][1]["type"], "null", "{s}");
    assert_eq!(s["$defs"]["UnixSeconds"]["format"], UNIX_SECONDS_FORMAT, "{s}");
}

/// The clock reads to the millisecond, so what's written reads back as the same value.
#[test]
fn now_reads_back_as_itself() {
    let t = now();
    assert_eq!(t.timestamp_subsec_nanos() % 1_000_000, 0, "{t:?}");
    let json = serde_json::json!({ "at": format(t), "maybe": null, "mtime": 0, "maybe_mtime": null });
    assert_eq!(serde_json::from_value::<Times>(json).unwrap().at, t);
}
