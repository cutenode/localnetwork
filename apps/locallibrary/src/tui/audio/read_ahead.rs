//! A file read ahead of where it's being decoded, on a thread of its own, so the audio thread
//! never waits on the drive. The decoder is pulled on the audio callback, which has to hand over
//! its next buffer (about 46 ms of sound) in time: one slow read (an iPod's hard disk spinning
//! up, a cheap USB stick pausing to write, Spotlight indexing the same drive) would be heard as a
//! dropout. With the file read ahead, the decoder reads bytes already in memory.
//!
//! The file is kept as chunks: [`AHEAD`] bytes from where the decoder reads, and [`BEHIND`] back
//! from there, for loops and short seeks back, at most 16 MiB a track. Only a seek further than
//! that waits on the drive, and then only for one chunk, which the reader fetches before any
//! other.

use rustc_hash::FxHashMap;
use std::io::{self, Read, Seek, SeekFrom};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

/// The size of a chunk: small enough that a read the decoder waits for (after a long seek) is
/// short, even from a hard disk.
const CHUNK: u64 = 64 * 1024;
/// How far ahead of the decoder the file is read: about 47 seconds of CD-quality WAV, minutes of
/// FLAC or MP3.
const AHEAD: u64 = 8 * 1024 * 1024;
/// How much is kept behind the decoder, for loops and seeks back.
const BEHIND: u64 = 4 * 1024 * 1024;

/// A file being read ahead (see the module). Reads and seeks like the file.
pub struct ReadAhead {
    shared: Arc<Shared>,
    len: u64,
    pos: u64,
    /// The chunk `pos` was last in, so reads within it don't take the lock.
    current: Option<(u64, Arc<[u8]>)>,
}

struct Shared {
    state: Mutex<State>,
    /// Signalled when a chunk comes in, the reader moves, the read fails, or the reader is gone.
    changed: Condvar,
}

#[derive(Default)]
struct State {
    chunks: FxHashMap<u64, Arc<[u8]>>,
    /// The chunk the decoder is in.
    want: u64,
    /// The read failed: why. Chunks already read can still be read.
    failed: Option<(io::ErrorKind, String)>,
    /// The reader was dropped: the thread stops.
    closed: bool,
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl ReadAhead {
    /// Read `source`, `len` bytes long, ahead on a new thread.
    pub fn new<R: Read + Seek + Send + 'static>(source: R, len: u64) -> io::Result<ReadAhead> {
        let shared = Arc::new(Shared { state: Mutex::new(State::default()), changed: Condvar::new() });
        let theirs = shared.clone();
        std::thread::Builder::new().name("read-ahead".into()).spawn(move || fill(source, len, &theirs))?;
        Ok(ReadAhead { shared, len, pos: 0, current: None })
    }

    /// The chunk at `index`, waiting for it if it hasn't been read yet.
    fn chunk(&mut self, index: u64) -> io::Result<Arc<[u8]>> {
        if let Some((i, data)) = &self.current
            && *i == index
        {
            return Ok(data.clone());
        }
        let mut state = self.shared.lock();
        if state.want != index {
            state.want = index;
            self.shared.changed.notify_all();
        }
        let data = loop {
            if let Some(data) = state.chunks.get(&index) {
                break data.clone();
            }
            if let Some((kind, why)) = &state.failed {
                return Err(io::Error::new(*kind, why.clone()));
            }
            state = self.shared.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
        };
        drop(state);
        self.current = Some((index, data.clone()));
        Ok(data)
    }

    /// The bytes read ahead of the decoder, in one run from where it is (for the tests).
    #[cfg(test)]
    pub fn ahead(&self) -> u64 {
        let state = self.shared.lock();
        let first = self.pos / CHUNK;
        let mut i = first;
        while state.chunks.contains_key(&i) {
            i += 1;
        }
        (i * CHUNK).min(self.len).saturating_sub(self.pos)
    }
}

impl Read for ReadAhead {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() || self.pos >= self.len {
            return Ok(0);
        }
        let data = self.chunk(self.pos / CHUNK)?;
        let at = (self.pos % CHUNK) as usize;
        // A chunk comes up short when the file was shorter than it said: that's its end.
        let Some(rest) = data.get(at..).filter(|r| !r.is_empty()) else {
            return Ok(0);
        };
        let n = rest.len().min(buf.len());
        buf[..n].copy_from_slice(&rest[..n]);
        self.pos += n as u64;
        Ok(n)
    }
}

impl Seek for ReadAhead {
    fn seek(&mut self, to: SeekFrom) -> io::Result<u64> {
        let pos = match to {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(d) => self.len.checked_add_signed(d),
            SeekFrom::Current(d) => self.pos.checked_add_signed(d),
        };
        self.pos = pos.ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "seek before the start"))?;
        Ok(self.pos)
    }
}

impl Drop for ReadAhead {
    fn drop(&mut self) {
        self.shared.lock().closed = true;
        self.shared.changed.notify_all();
    }
}

/// The reading thread: read the first chunk missing from where the decoder is to [`AHEAD`] past
/// it, and wait when there's nothing to read. Chunks further than [`BEHIND`] back are dropped,
/// and those ahead only past another [`BEHIND`]: a loop that goes back then plays on would
/// otherwise drop the furthest chunks and read them again with every chunk it plays.
fn fill<R: Read + Seek>(mut source: R, len: u64, shared: &Shared) {
    let _stopped = Stopped(shared);
    let last = len.div_ceil(CHUNK);
    let mut at = None;
    loop {
        let index = {
            let mut state = shared.lock();
            loop {
                if state.closed {
                    return;
                }
                let want = state.want;
                let keep = want.saturating_sub(BEHIND / CHUNK)..want + (AHEAD + BEHIND) / CHUNK;
                state.chunks.retain(|i, _| keep.contains(i));
                let read = want..(want + AHEAD / CHUNK).min(last);
                if let Some(i) = read.into_iter().find(|i| !state.chunks.contains_key(i)) {
                    break i;
                }
                state = shared.changed.wait(state).unwrap_or_else(PoisonError::into_inner);
            }
        };
        // Read without the lock, so the decoder can take what's there meanwhile.
        match read_chunk(&mut source, index, len, &mut at) {
            Ok(data) => {
                shared.lock().chunks.insert(index, data);
                shared.changed.notify_all();
            }
            Err(e) => {
                shared.lock().failed = Some((e.kind(), e.to_string()));
                shared.changed.notify_all();
                return;
            }
        }
    }
}

/// Fails the read when the reading thread panics (a source that panics on a read), so the decoder
/// gets an error rather than waiting for chunks no one will read: the track ends, as one whose
/// decoder panics does, instead of the audio thread hanging.
struct Stopped<'a>(&'a Shared);

impl Drop for Stopped<'_> {
    fn drop(&mut self) {
        if std::thread::panicking() {
            let mut state = self.0.lock();
            state.failed.get_or_insert_with(|| (io::ErrorKind::Other, "reading the file ahead stopped".into()));
            drop(state);
            self.0.changed.notify_all();
        }
    }
}

/// Chunk `index` of `source`, seeking only when it isn't where the last read left off (`at`).
fn read_chunk<R: Read + Seek>(source: &mut R, index: u64, len: u64, at: &mut Option<u64>) -> io::Result<Arc<[u8]>> {
    let start = index * CHUNK;
    if *at != Some(start) {
        source.seek(SeekFrom::Start(start))?;
    }
    let mut data = vec![0; CHUNK.min(len - start) as usize];
    let mut filled = 0;
    while filled < data.len() {
        match source.read(&mut data[filled..]) {
            Ok(0) => break,
            Ok(n) => filled += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) => {
                *at = None;
                return Err(e);
            }
        }
    }
    data.truncate(filled);
    *at = Some(start + filled as u64);
    Ok(data.into())
}

#[cfg(test)]
mod tests {
    use std::io::Cursor;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::time::{Duration, Instant};

    use super::*;

    /// Bytes that say where they are.
    fn bytes(len: usize) -> Vec<u8> {
        (0..len).map(|i| (i % 251) as u8).collect()
    }

    /// A drive that takes `delay` for every read, counts them, and says when it's dropped.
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
            std::thread::sleep(self.delay);
            let n = self.reads.fetch_add(1, Ordering::SeqCst);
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
        let mut r = ReadAhead::new(Cursor::new(data.clone()), len as u64).unwrap();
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
        let mut r = ReadAhead::new(Cursor::new(bytes(1000)), 5000).unwrap();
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
        let mut r = ReadAhead::new(slow, len as u64).unwrap();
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
        let mut r = ReadAhead::new(slow, len as u64).unwrap();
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
        let mut r = ReadAhead::new(slow, len as u64).unwrap();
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
        let mut r = ReadAhead::new(slow, len as u64).unwrap();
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
        let r = ReadAhead::new(slow, AHEAD * 4).unwrap();
        drop(r);
        wait_until("the file to be let go", || dropped.load(Ordering::SeqCst));
    }
}
