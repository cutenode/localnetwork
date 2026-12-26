//! The plugin the plugin host's tests run (`tests/it/plugins.rs`): loclib-plugin's echo example,
//! with what they need besides. Its `echo` command logs (`log`), fails (`fail`, an error kind,
//! with `message` and `fields`), answers an environment variable (`env`), takes this many
//! milliseconds to stop once its input closes (`linger`), writes a file once it has stopped
//! (`stopped`), exits (`exit`), never stops (`stuck`), answers its context (`context`) or the
//! folder it runs in (`cwd`), calls back (`call` with `params`), fetches (`fetch`, a `net/fetch`
//! request, its blobs named in its scratch folder, logging what it's answered and answering what
//! it fetched into a blob; with `orphan`, one a process it starts sends, see `--orphan`), sends
//! lines later from a process it starts (`late`, see `--late`) or
//! sends its rows in parts (`partial`, `partial_items`) when its
//! params say so; a command planned first answers its dry run with its `plan` param (its summary
//! the request as JSON unless it says, a `choose` in it asked until the param is given), then
//! writes `written` to each of the plan's files, waits to be cancelled with `wait`, and answers
//! the request it ran with; its operation answers the `edits` (and `inputs`) it's given; both ask the
//! question `ask` (a `Choice`) until they're given its param (or, `ask_again`, always), the
//! command then answering each of its questions' params as text, with spaces between; both
//! first write the `blobs` (by name, their bytes), `hard_links` and (on Unix) `links` they're
//! given to the scratch folder; a provider
//! other than echo's answers as its `answer` setting says (see `Test::provide`), a panel other
//! than echo's as its `panel` setting does (see `Test::render_panel`), and a check or a guard as
//! its `findings` setting does (see `checked`); a command given a `view` answers it as it is (once
//! its `blobs` are written); an analyzer named `heard` answers the fields written in the audio file
//! as JSON (beat grids, phrases and waveforms too, writing the files its `blobs` give first, and
//! taking away the files and folders its `remove` names and copying its `copy` pairs), and
//! one named `order` answers fields `a` (null for a one-byte audio file) then `b`, or fails naming
//! an empty audio file; its exporter names the playlists it's given in a note, and would write to
//! `outside`, or files of the `sizes` given, or writes `extra` too without saying so first, or says
//! it would write `only_dry` and doesn't, and
//! given a set or a mix writes its
//! tracklist; its importer answers a JSON file as it is (in a blob with the `blob` option); its
//! destinations are echo's (a vault kept in `destination/` where it runs, and a set published
//! nowhere, or as its `answer` setting says, or sending its recording as its `upload` setting says,
//! see `plugin::upload`; or answering what the host refuses, as its `misbehave` setting says, see
//! `plugin::misbehaves`), each request noted as `<method> <what>` in `asked`
//! where it runs; it logs each event it's told of and tells the user it heard it, suggesting
//! echo's `playlist` (or tells them what its payload's `tell` says); and its services run as their
//! names say (see `plugin::serve_service`). Any library source reads the files in the folders it's
//! given, and what `.json` files beside them say (see `plugin::read_library`).
//! `--manifest <file>` serves another manifest, `--protocol <version>` answers `hello` with
//! another protocol and stops, `--silent` never answers, `--paused <file>` logs `paused` and
//! serves only once `<file>` is there (exiting if it isn't by then, see [`WAIT`]), `--partials` sends an empty part of a view at the start of
//! each hook but a command's, `--wrong-fields` answers fields of the wrong type, and
//! `--without <feature>` leaves out that feature's hooks, and the feature from its `hello` (the
//! SDK's own too). `--orphan <line>` writes the line and holds the output it was given open for
//! 15 s: the host's, once the plugin that started it is killed. `--late <file> <line>...` writes
//! the lines once `<file>` is there, at once with an empty name, and exits (its `echo` command's
//! `late`, `{"after": file, "lines": [...]}`).

mod plugin;

use std::io::{BufRead, Write};

use loclib_plugin::serve;
use plugin::{Test, echo};
use serde_json::{Value, json};

fn main() {
    let (mut manifest, mut wrong_fields, mut without) = (echo::MANIFEST.to_string(), false, Vec::new());
    let mut paused = None;
    let mut args = std::env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = || args.next().expect("a value");
        match arg.as_str() {
            "--manifest" => manifest = std::fs::read_to_string(value()).unwrap(),
            "--protocol" => return hello(&value()),
            "--silent" => return std::io::stdin().lines().for_each(drop),
            "--orphan" => {
                println!("{}", value());
                return std::thread::sleep(std::time::Duration::from_secs(15));
            }
            "--late" => {
                let file = value();
                if file.is_empty() || waited(&file) {
                    args.for_each(|line| println!("{line}"));
                }
                return;
            }
            "--paused" => paused = Some(value()),
            "--wrong-fields" => wrong_fields = true,
            "--partials" => plugin::PARTIALS.store(true, std::sync::atomic::Ordering::SeqCst),
            "--without" => without.push(value()),
            other => panic!("unknown argument {other}"),
        }
    }
    if let Some(file) = paused {
        eprintln!("paused");
        if !waited(&file) {
            return;
        }
    }
    let hooks = Test { wrong_fields }.hooks(&without);
    serve(&manifest, hooks, std::io::stdin(), Saying { out: std::io::stdout(), without, greeted: Vec::new() });
}

/// How long it waits for a file: it reads no input meanwhile, so it can't see its host go, and
/// would outlive it.
const WAIT: std::time::Duration = std::time::Duration::from_secs(30);

/// Waits for `file` to be there, for at most [`WAIT`]: whether it is.
fn waited(file: &str) -> bool {
    let until = std::time::Instant::now() + WAIT;
    while !std::path::Path::new(file).exists() {
        if std::time::Instant::now() >= until {
            return false;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    true
}

/// Its output, the `hello` reply (its first line) without the features it does `without`.
struct Saying {
    out: std::io::Stdout,
    without: Vec<String>,
    /// The first line so far, until it's written.
    greeted: Vec<u8>,
}

impl Write for Saying {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        if self.without.is_empty() {
            return self.out.write(buf);
        }
        self.greeted.extend_from_slice(buf);
        if let Some(end) = self.greeted.iter().position(|&b| b == b'\n') {
            let mut reply: Value = serde_json::from_slice(&self.greeted[..end]).unwrap();
            if let Some(Value::Array(features)) = reply["result"].get_mut("features") {
                features.retain(|f| !self.without.iter().any(|w| f == w));
            }
            let rest = self.greeted.split_off(end);
            writeln!(self.out, "{reply}")?;
            self.out.write_all(&rest[1..])?;
            self.without.clear();
        }
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.out.flush()
    }
}

/// Answers `hello` speaking `protocol`, and stops.
fn hello(protocol: &str) {
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).unwrap();
    let hello: Value = serde_json::from_str(&line).unwrap();
    let plugin = json!({ "id": "echo", "version": "0.1.0" });
    println!(
        "{}",
        json!({ "jsonrpc": "2.0", "id": hello["id"], "result": { "protocol": protocol, "plugin": plugin } })
    );
}
