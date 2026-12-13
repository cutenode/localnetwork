use super::*;

/// A plugin being checked is given nothing: the host refuses whatever it calls back for.
#[test]
fn a_checked_plugin_is_given_nothing() {
    assert!(options().isolated);
}

/// What a plugin being tried asks to read is refused, should the host ever pass it on.
#[test]
fn a_tried_plugin_reads_nothing() {
    let refused = NoReads.read("drive.contents", Value::Null, &Ctx::silent()).unwrap_err();
    let said = format!("{refused:?}");
    assert!(said.contains("`plugin try` gives a plugin nothing to read, drive.contents included"), "{said}");
}
