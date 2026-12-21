use hegel::TestCase;
use hegel::generators as gs;
use serde_json::json;

use super::*;
use crate::atmosphere::identity::tests::{Records, StandIns};
use crate::atmosphere::tests::mock_pds::MockPds;

/// The publisher in these tests.
const PUBLISHER: &str = "did:plc:publisher";

/// The key of the release's version record.
const KEY: &str = "echo:1.0.0";

/// A data server that's also Local Network's directory and the PLC directory, for this thread.
fn publisher() -> (MockPds, StandIns) {
    let pds = MockPds::start();
    crate::testing::directory_on_this_thread(Some(pds.url.clone()));
    let stand_ins = StandIns::at(Records::default(), &pds.url);
    (pds, stand_ins)
}

/// A program for this computer's operating system and processor (as [`Release::program_here`] names
/// them) or another's, with `bytes`, stored as its blob.
fn program(pds: &MockPds, bytes: &[u8], here: bool) -> Value {
    let arch = arch_named(std::env::consts::ARCH);
    let (os, arch) = if here { (std::env::consts::OS, arch) } else { ("ios", "arm64") };
    let cid = pin::of(bytes);
    pds.put_blob(&cid, bytes.to_vec());
    let blob = json!({ "$type": "blob", "ref": { "$link": cid }, "mimeType": "application/octet-stream", "size": bytes.len() });
    json!({ "$type": BLOB, "fileName": "echo", "blob": blob, "target": { "os": os, "architectures": [arch] } })
}

/// A plugin artifact carrying `manifest`.
fn plugin(manifest: Value) -> Value {
    json!({ "$type": PLUGIN, "manifest": manifest })
}

/// A release of `artifacts` published by [`PUBLISHER`]: its direct link.
fn publish(pds: &MockPds, artifacts: Vec<Value>) -> String {
    let project = repo::at_uri(PUBLISHER, "software.release.project", "echo");
    let cid = pds.put(PUBLISHER, MANIFEST, "3m1", json!({ "project": project, "artifacts": artifacts }));
    let manifest = json!({ "uri": repo::at_uri(PUBLISHER, MANIFEST, "3m1"), "cid": cid });
    pds.put(PUBLISHER, VERSION, KEY, json!({ "project": project, "version": "1.0.0", "manifest": manifest }));
    repo::at_uri(PUBLISHER, VERSION, KEY)
}

/// A release reads as its version, the plugin's manifest and its programs, and the program built
/// for this computer is the one whose bytes come back.
#[test]
fn a_release_reads_as_its_manifest_and_programs() {
    let (pds, _stand_ins) = publisher();
    let manifest = json!({ "id": "echo", "version": "1.0.0" });
    let link =
        publish(&pds, vec![program(&pds, b"elsewhere", false), plugin(manifest.clone()), program(&pds, b"here", true)]);
    let release = read(&link).unwrap();
    assert_eq!(
        (release.uri.as_str(), release.did.as_str(), release.version.as_str()),
        (link.as_str(), PUBLISHER, "1.0.0")
    );
    assert_eq!(release.manifest, manifest);
    assert_eq!(release.programs.len(), 2);
    let here = release.program_here().unwrap();
    assert_eq!((here.cid.as_str(), here.size), (pin::of(b"here").as_str(), 4));
    assert_eq!(download(&release.did, here).unwrap(), b"here");
}

/// A link to anything but a release's version record is refused before anything is asked.
#[test]
fn only_a_version_records_link_is_a_releases() {
    for link in
        ["https://example.com/echo", "at://did:plc:publisher", "at://did:plc:publisher/software.release.manifest/3m1"]
    {
        let e = read(link).unwrap_err().to_string();
        assert!(e.contains("isn't a release's link: give at://ACCOUNT/software.release.version/KEY"), "{e}");
    }
}

/// A release that isn't what its records say is refused, saying why: its version missing, its
/// manifest another account's or changed since the version named it, or without exactly one
/// plugin artifact.
#[hegel::test(test_cases = 20)]
fn prop_a_release_is_refused_unless_its_records_agree(tc: TestCase) {
    let (pds, _stand_ins) = publisher();
    let plugins = tc.draw(gs::integers::<usize>().max_value(2));
    let link = publish(&pds, (0..plugins).map(|_| plugin(json!({ "id": "echo" }))).collect());
    let broken = tc.draw(gs::integers::<u8>().max_value(3));
    let mut version = pds.record(PUBLISHER, VERSION, KEY).unwrap().0;
    match broken {
        1 => version["manifest"]["uri"] = repo::at_uri("did:plc:other", MANIFEST, "3m1").into(),
        2 => version["manifest"]["cid"] = "bafyreiother".into(),
        3 => version = json!(null),
        _ => {}
    }
    match version.is_null() {
        true => pds.put(PUBLISHER, VERSION, "other", json!({})),
        false => pds.put(PUBLISHER, VERSION, KEY, version),
    };
    let read = read(if broken == 3 { "at://did:plc:publisher/software.release.version/gone" } else { &link });
    let said = match (broken, plugins) {
        (1, _) => "its manifest isn't a software.release.manifest of the same account",
        (2, _) => "its manifest has changed since it was named",
        (3, _) => "Local Network's directory doesn't have it",
        (_, 1) => return assert_eq!(read.unwrap().manifest, json!({ "id": "echo" })),
        (_, n) => {
            return assert!(read.unwrap_err().to_string().contains(&format!("it has {n} {PLUGIN} artifacts, not one")));
        }
    };
    let e = read.unwrap_err().to_string();
    assert!(e.contains(said), "{e}");
}

/// A program is fetched only when it's within the size a plugin's may be, and kept only when its
/// bytes are the ones its CID names; a data server without it says so.
#[hegel::test(test_cases = 20)]
fn prop_a_program_is_only_the_bytes_its_cid_names(tc: TestCase) {
    let (pds, _stand_ins) = publisher();
    let bytes = tc.draw(gs::vecs(gs::integers::<u8>()).min_size(1).max_size(64));
    let mut program = Program::of(&program(&pds, &bytes, true)).unwrap();
    let case = tc.draw(gs::integers::<u8>().max_value(3));
    match case {
        1 => pds.put_blob(&program.cid, [bytes.as_slice(), b"!"].concat()),
        2 => program.size = MOST_BYTES + 1,
        3 => program.cid = pin::of(b"never stored"),
        _ => {}
    }
    let asked = pds.calls("com.atproto.sync.getBlob").len();
    let got = download(PUBLISHER, &program);
    let e = match case {
        0 => return assert_eq!(got.unwrap(), bytes),
        _ => got.unwrap_err().to_string(),
    };
    let said = [
        "",
        "the plugin's program isn't the release's: its bytes aren't",
        "16777217 bytes, more than the 16 MiB",
        "its data server answered 400",
    ];
    assert!(e.contains(said[case as usize]), "{e}");
    let fetched = pds.calls("com.atproto.sync.getBlob").len() - asked;
    assert_eq!(fetched, usize::from(case != 2), "a program too big is never fetched");
}

/// A processor is named as software.release names it, and one it has no name for keeps Rust's.
#[test]
fn a_processor_is_named_as_releases_name_it() {
    let named = ["x86_64", "aarch64", "x86", "riscv64"].map(arch_named);
    assert_eq!(named, ["amd64", "arm64", "386", "riscv64"]);
}

/// A program is fetched only from a data server on the internet: one on this computer or its
/// network is never asked.
#[test]
fn a_program_is_fetched_only_from_a_public_data_server() {
    let (pds, _stand_ins) = publisher();
    let program = Program::of(&program(&pds, b"here", true)).unwrap();
    pds.set_data_server(Some("http://127.0.0.1:1"));
    let e = download(PUBLISHER, &program).unwrap_err().to_string();
    assert!(e.contains(&format!("the data server {PUBLISHER} names isn't asked")), "{e}");
    assert!(pds.calls("com.atproto.sync.getBlob").is_empty());
}

/// A program is built for this computer only when its target names both its operating system and
/// one of its processors.
#[hegel::test(test_cases = 50)]
fn prop_a_program_is_built_for_its_targets_alone(tc: TestCase) {
    let names = vec!["linux", "macos", "windows", "amd64", "arm64", "386"];
    let os = tc.draw(gs::optional(gs::sampled_from(names.clone())));
    let architectures: Vec<&str> = tc.draw(gs::vecs(gs::sampled_from(names.clone())).max_size(3));
    let (here_os, here_arch) = (tc.draw(gs::sampled_from(names.clone())), tc.draw(gs::sampled_from(names)));
    let program = Program {
        cid: String::new(),
        size: 0,
        os: os.map(String::from),
        architectures: architectures.iter().map(|a| a.to_string()).collect(),
    };
    assert_eq!(program.built_for(here_os, here_arch), os == Some(here_os) && architectures.contains(&here_arch));
}
