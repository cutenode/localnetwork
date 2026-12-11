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

/// SIGPIPE from a write to stdout once its reader has gone ends the process by SIGPIPE: the
/// handler puts back SIGPIPE's default disposition and raises it again. `plugins.rs`'s
/// `a_command_whose_reader_stopped_ends_quietly` sees the process end, which writes no coverage;
/// here SIGPIPE is held blocked, so it's left pending instead of ending the test.
#[test]
fn sigpipe_with_stdout_closed_ends_the_process_by_sigpipe() {
    // SAFETY: plain signal-mask, disposition and file-descriptor calls, each put back before the
    // asserts. Blocked, the raised SIGPIPE is pending, and ignoring it discards it.
    let (raised, disposition) = unsafe {
        let mut sigpipe: libc::sigset_t = std::mem::zeroed();
        libc::sigemptyset(&mut sigpipe);
        libc::sigaddset(&mut sigpipe, libc::SIGPIPE);
        let mut mask: libc::sigset_t = std::mem::zeroed();
        assert_eq!(libc::pthread_sigmask(libc::SIG_BLOCK, &sigpipe, &mut mask), 0);
        let previous = libc::signal(libc::SIGPIPE, libc::SIG_IGN);
        let mut pipe = [0; 2];
        assert_eq!(libc::pipe(pipe.as_mut_ptr()), 0);
        libc::close(pipe[0]);
        let saved = libc::dup(libc::STDOUT_FILENO);
        libc::dup2(pipe[1], libc::STDOUT_FILENO);
        libc::close(pipe[1]);

        on_sigpipe(libc::SIGPIPE);

        libc::dup2(saved, libc::STDOUT_FILENO);
        libc::close(saved);
        let mut pending: libc::sigset_t = std::mem::zeroed();
        libc::sigpending(&mut pending);
        let raised = libc::sigismember(&pending, libc::SIGPIPE) == 1;
        let disposition = libc::signal(libc::SIGPIPE, libc::SIG_IGN);
        libc::pthread_sigmask(libc::SIG_SETMASK, &mask, std::ptr::null_mut());
        libc::signal(libc::SIGPIPE, previous);
        (raised, disposition)
    };
    assert!(raised, "SIGPIPE wasn't raised");
    assert_eq!(disposition, libc::SIG_DFL, "SIGPIPE's default disposition wasn't put back");
}
