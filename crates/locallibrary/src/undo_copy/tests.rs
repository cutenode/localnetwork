use super::*;

/// An undo copy taken in the same millisecond as one already there gets a name of its own.
#[test]
fn two_undo_copies_in_one_millisecond_get_two_folders() {
    let dir = tempfile::tempdir().unwrap();
    let mut id = "20261202T120000.000Z".to_string();
    assert_eq!(unused(dir.path(), &mut id), dir.path().join("20261202T120000.000Z"));
    std::fs::create_dir(dir.path().join(&id)).unwrap();
    std::fs::create_dir(dir.path().join("20261202T120000.000Z_")).unwrap();
    assert_eq!(unused(dir.path(), &mut id), dir.path().join("20261202T120000.000Z__"));
    assert_eq!(id, "20261202T120000.000Z__");
}
