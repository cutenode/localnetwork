use super::*;

/// SIGPIPE from a write to anything but a closed stdout (a plugin that stopped before reading
/// its input) doesn't end the process: the write fails instead. Regression: a plugin exiting at
/// once ended `plugin try` by SIGPIPE, with no status, on Linux.
#[test]
fn sigpipe_with_stdout_open_lets_the_process_go_on() {
    stop_on_closed_stdout();
    // SAFETY: raising a signal has no preconditions; its handler is what's tested.
    assert_eq!(unsafe { libc::raise(libc::SIGPIPE) }, 0);
}
