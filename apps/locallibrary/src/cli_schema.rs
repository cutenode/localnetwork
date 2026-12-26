//! `docs/cli.schema.json`: what each command prints with `--json`, made from the types it prints.
//! A command says what it prints beside its code, with [`json_output!`]. The tests here write the
//! file, and fail when it's out of date or a command says nothing; the integration tests check
//! every `--json` document they read against it (`tests/it/cli_schema.rs`).

/// What the commands in a module print with `--json`, each by its words (`"drive info"`): the
/// type it prints, or the types when it prints one of several (`Checked<A> | Envelope<B, C>`).
/// Only the tests read it, so it's left out of every other build.
macro_rules! json_output {
    ($($command:literal => $($output:ty)|+),+ $(,)?) => {
        #[cfg(test)]
        const _: () = {
            $(inventory::submit! {
                $crate::cli_schema::Declared {
                    command: $command,
                    outputs: &[$($crate::cli_schema::schema_of::<$output>),+],
                }
            })+
        };
    };
}

/// A command that prints no document of its own, only an error under `--json` (the player, which
/// needs a terminal, and `plugin serve`, which speaks a plugin's protocol on stdout).
#[cfg(test)]
pub enum NoDocument {}

#[cfg(test)]
impl schemars::JsonSchema for NoDocument {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "NoDocument".into()
    }

    fn inline_schema() -> bool {
        true
    }

    fn json_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
        false.into()
    }
}

/// A command's declaration (see [`json_output!`]).
#[cfg(test)]
pub struct Declared {
    pub command: &'static str,
    pub outputs: &'static [fn(&mut schemars::SchemaGenerator) -> schemars::Schema],
}

#[cfg(test)]
inventory::collect!(Declared);

#[cfg(test)]
pub fn schema_of<T: schemars::JsonSchema>(g: &mut schemars::SchemaGenerator) -> schemars::Schema {
    g.subschema_for::<T>()
}

#[cfg(test)]
mod tests;
