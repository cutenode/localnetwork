//! `locallibrary export ...`: what goes out of the DJ's whole library and comes into it,
//! `export` and `import`. (A drive's stored copies are the `export` group's, in `export_group_cmd`.)

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use clap::{Args, Subcommand};
use locallibrary::progress::Ctx;

use crate::output::Output;

#[derive(Args)]
pub struct WholeArgs {
    #[command(subcommand)]
    command: WholeCommand,
}

#[derive(Subcommand)]
enum WholeCommand {
    /// Write the whole library as M3U8, CSV or text, or in a plugin's format (other DJ software's,
    /// rekordbox XML)
    Export(crate::export_cmd::WholeExportArgs),
    /// Read another program's file with a plugin: keys, BPMs, cues and My Tags added to the
    /// tracks it finds, plays kept as sessions. One file brings all of them together, as `library
    /// export --format` writes them out
    Import(crate::plugin_cmd::ImportArgs),
}

pub fn run(args: WholeArgs, vault: &Option<PathBuf>, out: Output, ctx: &Ctx<'_>) -> Result<ExitCode> {
    match args.command {
        WholeCommand::Export(a) => crate::export_cmd::whole(a, vault, out, ctx),
        WholeCommand::Import(a) => crate::plugin_cmd::import(a, vault, out, ctx),
    }
}
