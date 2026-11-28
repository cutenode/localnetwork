use super::{posix, powershell};

/// On Windows a path stays as typed, a word cmd and PowerShell both read the same goes in double
/// quotes, and one either would expand goes in PowerShell's single quotes, each quote in it
/// (curly ones too) doubled.
#[test]
fn windows_words_are_quoted_as_powershell_and_cmd_read_them() {
    assert_eq!(powershell(r"E:\.tmp5xQ\volumes\Club"), r"E:\.tmp5xQ\volumes\Club");
    assert_eq!(powershell(r"D:\DJ USB"), r#""D:\DJ USB""#);
    assert_eq!(powershell("DJ's USB"), r#""DJ's USB""#);
    assert_eq!(powershell("@home"), r#""@home""#);
    assert_eq!(powershell("DJ's $USB"), "'DJ''s $USB'");
    assert_eq!(powershell("100%"), "'100%'");
    assert_eq!(powershell("DJ\u{2019}s \u{201c}Club\u{201d}"), "'DJ\u{2019}\u{2019}s \u{201c}Club\u{201d}'");
}

/// A POSIX shell reads `\` as an escape, so a Windows path is quoted there.
#[test]
fn posix_words_are_quoted_as_a_posix_shell_reads_them() {
    assert_eq!(posix("/Volumes/USB@2"), "/Volumes/USB@2");
    assert_eq!(posix("/Volumes/DJ USB"), r#""/Volumes/DJ USB""#);
    assert_eq!(posix(r"E:\Club"), r"'E:\Club'");
    assert_eq!(posix("DJ's $USB"), r"'DJ'\''s $USB'");
}
