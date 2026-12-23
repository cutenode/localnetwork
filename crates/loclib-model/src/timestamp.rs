//! Instants as locallibrary writes them, in `--json` output, the sidecar's answers and its own
//! files: RFC 3339 in UTC to the millisecond, `2026-12-16T12:34:56.789Z`. chrono's own format
//! drops trailing zeros, so its length follows the clock (none, 3, 6 or 9 digits of a second).
//!
//! A field takes it with `#[serde(with = "Timestamp")]` (or [`OptionalTimestamp`] for an
//! `Option`). schemars reads the same attribute as "described as [`Timestamp`]", which gives the
//! field `format: date-time` and [`PATTERN`], so the one attribute sets both. Reading takes any
//! RFC 3339 instant, whatever its offset or precision, and keeps it to the millisecond, so what
//! another program wrote finer writes back as the same value it read as.
//!
//! The clock is read with [`now`], to the millisecond, so an instant reads back from a file as the
//! same value it was before it was written: a snapshot's id hashes its time, and lineages are
//! compared entry by entry. clippy.toml refuses `Utc::now` elsewhere.
//!
//! A file's modification time is the one exception: whole unix seconds, as file systems compare
//! it ([`UnixSeconds`]), until it's written as a timestamp too.

use chrono::{DateTime, SecondsFormat, SubsecRound, Utc};
use serde::{Deserialize, Deserializer, Serializer};

/// What every [`Timestamp`] matches.
pub const PATTERN: &str = r"^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z$";

/// The current instant, to the millisecond, as it's written.
#[expect(clippy::disallowed_methods, reason = "the one place the clock is read")]
pub fn now() -> DateTime<Utc> {
    Utc::now().trunc_subsecs(3)
}

/// `t` as a timestamp: `2026-12-16T12:34:56.789Z`.
pub fn format(t: DateTime<Utc>) -> String {
    t.to_rfc3339_opts(SecondsFormat::Millis, true)
}

/// A `DateTime<Utc>` field written as a timestamp (see the module docs).
pub enum Timestamp {}

impl Timestamp {
    /// For serde's `with`.
    pub fn serialize<S: Serializer>(t: &DateTime<Utc>, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&format(*t))
    }

    /// For serde's `with`: any RFC 3339 instant, to the millisecond.
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<DateTime<Utc>, D::Error> {
        DateTime::<Utc>::deserialize(d).map(|t| t.trunc_subsecs(3))
    }
}

/// An `Option<DateTime<Utc>>` field written as a timestamp or `null`.
pub enum OptionalTimestamp {}

impl OptionalTimestamp {
    /// For serde's `with`.
    pub fn serialize<S: Serializer>(t: &Option<DateTime<Utc>>, s: S) -> Result<S::Ok, S::Error> {
        match t {
            Some(t) => Timestamp::serialize(t, s),
            None => s.serialize_none(),
        }
    }

    /// For serde's `with`.
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<DateTime<Utc>>, D::Error> {
        Ok(Option::<DateTime<Utc>>::deserialize(d)?.map(|t| t.trunc_subsecs(3)))
    }
}

/// A file's modification time as an `i64` of whole unix seconds, written as it is.
pub enum UnixSeconds {}

impl UnixSeconds {
    /// For serde's `with`.
    pub fn serialize<S: Serializer>(secs: &i64, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_i64(*secs)
    }

    /// For serde's `with`.
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<i64, D::Error> {
        i64::deserialize(d)
    }
}

/// [`UnixSeconds`] or `null`.
pub enum OptionalUnixSeconds {}

impl OptionalUnixSeconds {
    /// For serde's `with`.
    pub fn serialize<S: Serializer>(secs: &Option<i64>, s: S) -> Result<S::Ok, S::Error> {
        match secs {
            Some(secs) => UnixSeconds::serialize(secs, s),
            None => s.serialize_none(),
        }
    }

    /// For serde's `with`.
    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
        Option::<i64>::deserialize(d)
    }
}

/// What [`UnixSeconds`]' schemas say, for a check of the schemas to tell them apart.
pub const UNIX_SECONDS_FORMAT: &str = "unix-seconds";

#[cfg(feature = "schemars")]
mod schema {
    use std::borrow::Cow;

    use schemars::{JsonSchema, Schema, SchemaGenerator, json_schema};

    use super::{OptionalTimestamp, OptionalUnixSeconds, PATTERN, Timestamp, UNIX_SECONDS_FORMAT, UnixSeconds};

    const TIMESTAMP: &str = "An instant: RFC 3339 in UTC to the millisecond (`2026-12-16T12:34:56.789Z`).";
    const UNIX: &str = "A file's modification time in whole seconds since 1970-01-01 UTC.";

    impl JsonSchema for Timestamp {
        fn schema_name() -> Cow<'static, str> {
            "Timestamp".into()
        }

        fn json_schema(_: &mut SchemaGenerator) -> Schema {
            json_schema!({ "type": "string", "format": "date-time", "pattern": PATTERN, "description": TIMESTAMP })
        }
    }

    impl JsonSchema for OptionalTimestamp {
        fn inline_schema() -> bool {
            true
        }

        // What schemars asks of an `Option` field's type to leave it out of a request's `required`, as it
        // would for the `Option` this stands for.
        fn _schemars_private_is_option() -> bool {
            true
        }

        fn schema_name() -> Cow<'static, str> {
            "OptionalTimestamp".into()
        }

        fn json_schema(g: &mut SchemaGenerator) -> Schema {
            json_schema!({ "anyOf": [g.subschema_for::<Timestamp>(), { "type": "null" }] })
        }
    }

    impl JsonSchema for UnixSeconds {
        fn schema_name() -> Cow<'static, str> {
            "UnixSeconds".into()
        }

        fn json_schema(_: &mut SchemaGenerator) -> Schema {
            json_schema!({ "type": "integer", "format": UNIX_SECONDS_FORMAT, "description": UNIX })
        }
    }

    impl JsonSchema for OptionalUnixSeconds {
        fn inline_schema() -> bool {
            true
        }

        // What schemars asks of an `Option` field's type to leave it out of a request's `required`, as it
        // would for the `Option` this stands for.
        fn _schemars_private_is_option() -> bool {
            true
        }

        fn schema_name() -> Cow<'static, str> {
            "OptionalUnixSeconds".into()
        }

        fn json_schema(g: &mut SchemaGenerator) -> Schema {
            json_schema!({ "anyOf": [g.subschema_for::<UnixSeconds>(), { "type": "null" }] })
        }
    }
}

#[cfg(test)]
mod tests;
