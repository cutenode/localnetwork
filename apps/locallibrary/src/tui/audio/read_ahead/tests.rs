use std::io::Cursor;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use super::*;

/// Bytes that say where they are.
fn bytes(len: usize) -> Vec<u8> {
    (0..len).map(|i| (i % 251) as u8).collect()
}

/// A drive that takes `delay` for every read, counts them (as they start), and says when it's
/// dropped.
struct Slow {
    inner: Cursor<Vec<u8>>,
    delay: Duration,
    reads: Arc<AtomicUsize>,
    dropped: Arc<AtomicBool>,
    fail_after: Option<usize>,
    panic_after: Option<usize>,
}

impl Slow {
    fn new(data: Vec<u8>, delay: Duration) -> Slow {
        Slow {
            inner: Cursor::new(data),
            delay,
            reads: Arc::default(),
            dropped: Arc::default(),
            fail_after: None,
            panic_after: None,
        }
    }
}

impl Read for Slow {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.reads.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(self.delay);
        if self.fail_after.is_some_and(|f| n >= f) {
            return Err(io::Error::other("the drive went away"));
        }
        if self.panic_after.is_some_and(|f| n >= f) {
            panic!("a source that panics");
        }
        self.inner.read(buf)
    }
}

impl Seek for Slow {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        self.inner.seek(to)
    }
}

impl Drop for Slow {
    fn drop(&mut self) {
        self.dropped.store(true, Ordering::SeqCst);
    }
}

/// Whether a read-ahead thread has a file under `root` open.
pub fn open_under(root: &Path) -> bool {
    open_paths().iter().any(|p| p.starts_with(root))
}

fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
    let until = Instant::now() + Duration::from_secs(10);
    while !done() {
        assert!(Instant::now() < until, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// Reads and seeks give the file's bytes, wherever they land: in a chunk, across chunks, past
/// what's kept behind, at and past the end.
#[test]
fn reads_and_seeks_give_the_files_bytes() {
    let len = (AHEAD + BEHIND + 3 * CHUNK + 123) as usize;
    let data = bytes(len);
    let mut r = ReadAhead::new(Cursor::new(data.clone()), len as u64, Path::new("")).unwrap();
    let mut all = Vec::new();
    r.read_to_end(&mut all).unwrap();
    assert!(all == data, "read through");

    let mut seed = 7u64;
    for _ in 0..500 {
        seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
        let at = (seed >> 33) % (len as u64 + 10);
        let n = ((seed >> 13) % (3 * CHUNK)) as usize;
        assert_eq!(r.seek(SeekFrom::Start(at)).unwrap(), at);
        let mut buf = vec![0; n];
        let mut got = 0;
        while got < n {
            match r.read(&mut buf[got..]).unwrap() {
                0 => break,
                k => got += k,
            }
        }
        let want = &data[(at as usize).min(len)..(at as usize + n).min(len)];
        assert!(&buf[..got] == want, "{n} bytes at {at}");
    }
    assert_eq!(r.seek(SeekFrom::End(-10)).unwrap(), len as u64 - 10);
    assert_eq!(r.seek(SeekFrom::Current(4)).unwrap(), len as u64 - 6);
    assert!(r.seek(SeekFrom::Current(-(len as i64))).is_err(), "before the start");
}

/// A file shorter than it said ends where it does.
#[test]
fn a_file_shorter_than_it_said_ends_there() {
    let mut r = ReadAhead::new(Cursor::new(bytes(1000)), 5000, Path::new("")).unwrap();
    let mut all = Vec::new();
    r.read_to_end(&mut all).unwrap();
    assert_eq!(all.len(), 1000);
}

/// From a drive that takes 20 ms a read, longer than half the audio callback's budget, what's
/// been read ahead comes back with no read at all: the whole of it, much faster than the
/// drive could give one chunk.
#[test]
fn what_is_read_ahead_never_waits_on_the_drive() {
    let len = AHEAD as usize;
    let data = bytes(len);
    let slow = Slow::new(data.clone(), Duration::from_millis(20));
    let reads = slow.reads.clone();
    let mut r = ReadAhead::new(slow, len as u64, Path::new("")).unwrap();
    let mut first = [0; 1];
    r.read_exact(&mut first).unwrap();
    wait_until("the read ahead", || r.ahead() == len as u64 - 1);
    let before = reads.load(Ordering::SeqCst);

    let started = Instant::now();
    let mut rest = Vec::new();
    r.read_to_end(&mut rest).unwrap();
    // The drive would take 2.5 s for it.
    assert!(started.elapsed() < Duration::from_millis(250), "took {:?}", started.elapsed());
    assert_eq!(reads.load(Ordering::SeqCst), before, "read nothing more");
    assert!(rest == data[1..]);
}

/// A loop going back over what's just played comes from memory too, however many times round,
/// and reads nothing again.
#[test]
fn a_loop_plays_from_memory() {
    let len = (2 * AHEAD) as usize;
    let data = bytes(len);
    let slow = Slow::new(data.clone(), Duration::from_millis(1));
    let reads = slow.reads.clone();
    let mut r = ReadAhead::new(slow, len as u64, Path::new("")).unwrap();
    // Play up to BEHIND in, and let it read ahead from there (from the chunk the last byte
    // played was in).
    let mut played = vec![0; BEHIND as usize];
    r.read_exact(&mut played).unwrap();
    wait_until("the read ahead", || r.ahead() == AHEAD - CHUNK);
    let settled = reads.load(Ordering::SeqCst);

    // A loop from halfway through what's played to where it is, round five times.
    let back = BEHIND / 2;
    let mut buf = vec![0; (BEHIND - back) as usize];
    for _ in 0..5 {
        r.seek(SeekFrom::Start(back)).unwrap();
        r.read_exact(&mut buf).unwrap();
        assert!(buf == data[back as usize..BEHIND as usize]);
    }
    std::thread::sleep(Duration::from_millis(20));
    assert_eq!(reads.load(Ordering::SeqCst), settled, "read nothing more");
}

/// A drive that fails (unplugged) gives an error to the read that needs what it couldn't
/// read, rather than leaving it waiting; what was read before still reads.
#[test]
fn a_failing_drive_errors_instead_of_hanging() {
    let len = (4 * CHUNK) as usize;
    let mut slow = Slow::new(bytes(len), Duration::ZERO);
    slow.fail_after = Some(1);
    let mut r = ReadAhead::new(slow, len as u64, Path::new("")).unwrap();
    let mut buf = vec![0; CHUNK as usize];
    r.read_exact(&mut buf).unwrap();
    let err = r.read_exact(&mut buf).unwrap_err();
    assert!(err.to_string().contains("the drive went away"), "{err}");
    r.seek(SeekFrom::Start(10)).unwrap();
    r.read_exact(&mut buf[..100]).unwrap();
}

/// A source that panics stops the read with an error for what it hadn't read, rather than
/// leaving the decoder (on the audio thread) waiting for it.
#[test]
fn a_source_that_panics_errors_instead_of_hanging() {
    let len = (4 * CHUNK) as usize;
    let mut slow = Slow::new(bytes(len), Duration::ZERO);
    slow.panic_after = Some(1);
    let mut r = ReadAhead::new(slow, len as u64, Path::new("")).unwrap();
    let mut buf = vec![0; CHUNK as usize];
    r.read_exact(&mut buf).unwrap();
    let err = r.read_exact(&mut buf).unwrap_err();
    assert!(err.to_string().contains("reading the file ahead stopped"), "{err}");
}

/// Dropping the reader stops its thread, which lets the file go.
#[test]
fn dropping_the_reader_lets_the_file_go() {
    let slow = Slow::new(bytes((AHEAD * 4) as usize), Duration::from_millis(1));
    let dropped = slow.dropped.clone();
    let r = ReadAhead::new(slow, AHEAD * 4, Path::new("")).unwrap();
    drop(r);
    wait_until("the file to be let go", || dropped.load(Ordering::SeqCst));
}

/// Dropped in the middle of a slow read (a disk spinning back up), the reader's file stays open
/// until the read returns: an eject waits for it to close, and only for files on its own drive.
#[test]
fn an_eject_waits_for_the_drives_files_to_close() {
    let slow = Slow::new(bytes((4 * CHUNK) as usize), Duration::from_millis(500));
    let (reads, dropped) = (slow.reads.clone(), slow.dropped.clone());
    let r = ReadAhead::new(slow, 4 * CHUNK, Path::new("/Volumes/IPOD/Contents/a.mp3")).unwrap();
    wait_until("a read to start", || reads.load(Ordering::SeqCst) > 0);
    drop(r);
    wait_closed(Path::new("/Volumes/USB"));
    assert!(!dropped.load(Ordering::SeqCst), "another drive's eject doesn't wait for it");
    wait_closed(Path::new("/Volumes/IPOD"));
    assert!(dropped.load(Ordering::SeqCst), "closed when the eject goes on");
}

/// However the decoder reads and seeks (back into a loop, far ahead past what's read, past the
/// end), it gets the file's bytes, as it would from the file.
#[hegel::test(test_cases = 60)]
fn prop_reads_and_seeks_anywhere_give_the_files_bytes(tc: hegel::TestCase) {
    use hegel::generators as gs;
    // Up to past what's kept ahead and behind, so chunks are dropped and read again.
    let len = tc.draw(gs::integers::<usize>().max_value(((AHEAD + 2 * BEHIND) as usize) + 3 * CHUNK as usize));
    let data = bytes(len);
    let mut r = ReadAhead::new(Cursor::new(data.clone()), len as u64, Path::new("")).unwrap();
    let mut file = Cursor::new(data);
    for _ in 0..tc.draw(gs::integers::<usize>().max_value(20)) {
        let to = match tc.draw(gs::integers::<u8>().max_value(3)) {
            0 => SeekFrom::Start(tc.draw(gs::integers::<u64>().max_value(len as u64 + CHUNK))),
            1 => SeekFrom::Current(tc.draw(gs::integers::<i64>().min_value(-(len as i64)).max_value(len as i64))),
            2 => SeekFrom::End(-tc.draw(gs::integers::<i64>().min_value(0).max_value(len as i64))),
            _ => {
                let mut want = vec![0; tc.draw(gs::integers::<usize>().max_value(3 * CHUNK as usize))];
                let mut got = want.clone();
                let n = r.read(&mut got).unwrap();
                let m = file.read(&mut want).unwrap();
                // A read may stop at a chunk's end, as a file's may: what it gives is the file's.
                assert!(n <= m && (n > 0 || m == 0), "read {n} where the file gave {m}");
                assert_eq!(got[..n], want[..n]);
                file.seek(SeekFrom::Current(n as i64 - m as i64)).unwrap();
                continue;
            }
        };
        assert_eq!(r.seek(to).ok(), file.seek(to).ok(), "seeking {to:?}");
    }
}

/// From a drive that ends before the file's length said, fails or panics partway, the decoder
/// gets the file's bytes up to there, then the end or an error: never other bytes, never a wait.
#[hegel::test(test_cases = 60)]
fn prop_a_drive_that_stops_partway_gives_the_files_bytes_then_ends(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let len = tc.draw(gs::integers::<usize>().max_value(6 * CHUNK as usize));
    let said = len as u64 + tc.draw(gs::integers::<u64>().max_value(2 * CHUNK));
    let mut slow = Slow::new(bytes(len), Duration::ZERO);
    let stops = tc.draw(gs::integers::<u8>().max_value(2));
    let after = tc.draw(gs::integers::<usize>().max_value(8));
    match stops {
        1 => slow.fail_after = Some(after),
        2 => slow.panic_after = Some(after),
        _ => {}
    }
    let mut r = ReadAhead::new(slow, said, Path::new("")).unwrap();
    let mut got = Vec::new();
    match r.read_to_end(&mut got) {
        Ok(_) => assert_eq!(got, bytes(len)),
        Err(e) => {
            assert_ne!(stops, 0, "a drive that didn't stop errored: {e}");
            assert_eq!(got, bytes(len)[..got.len()], "bytes before the error are the file's");
        }
    }
}
