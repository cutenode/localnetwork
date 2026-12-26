//! A file read ahead of where it's being decoded, on a thread of its own, so the audio thread
//! playing on never waits on the drive. The decoder is pulled on the audio callback, which has
//! to hand over its next buffer (about 46 ms of sound) in time: one slow read (an iPod's hard
//! disk spinning up, a cheap USB drive pausing to write, Spotlight indexing the same drive) would
//! be heard as a dropout. With the file read ahead, the decoder reads bytes already in memory.
//!
//! The file is kept as chunks: [`AHEAD`] bytes from where the decoder reads, and [`BEHIND`] back
//! from there, for loops and short seeks back, at most 16 MiB a track. Only a seek further than
//! that waits on the drive: for the chunk the reader is in the middle of, then the one sought
//! to, which it fetches before any other.
//!
//! Dropping the reader doesn't close the file at once: its thread closes it when the read it's
//! in returns. An eject waits for that ([`wait_closed`]).

use rustc_hash::FxHashMap;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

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

/// The paths of the files read-ahead threads have open, once for each.
static OPEN: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
/// Signalled when a read-ahead thread closes its file.
static CLOSED: Condvar = Condvar::new();
/// How long [`wait_closed`] waits: a read from a hard disk spinning back up takes a few seconds.
const CLOSING: Duration = Duration::from_secs(10);

fn open_paths() -> MutexGuard<'static, Vec<PathBuf>> {
    OPEN.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Wait until no read-ahead thread has a file under `root` open, for at most [`CLOSING`]: an
/// eject waits on this after stopping the player, or a thread still in a read from the drive
/// would keep it busy. Past that, the eject goes on, and fails if the drive is still busy.
pub fn wait_closed(root: &Path) {
    let open = open_paths();
    let _ = CLOSED.wait_timeout_while(open, CLOSING, |open| open.iter().any(|p| p.starts_with(root)));
}

/// Held by a read-ahead thread while its file at the path is open.
struct Holding(PathBuf);

impl Holding {
    fn new(path: &Path) -> Holding {
        open_paths().push(path.to_path_buf());
        Holding(path.to_path_buf())
    }
}

impl Drop for Holding {
    fn drop(&mut self) {
        let mut open = open_paths();
        if let Some(i) = open.iter().position(|p| *p == self.0) {
            open.swap_remove(i);
        }
        drop(open);
        CLOSED.notify_all();
    }
}

impl ReadAhead {
    /// Read `source`, the file at `path`, `len` bytes long, ahead on a new thread.
    pub fn new<R: Read + Seek + Send + 'static>(source: R, len: u64, path: &Path) -> io::Result<ReadAhead> {
        let shared = Arc::new(Shared { state: Mutex::new(State::default()), changed: Condvar::new() });
        let theirs = shared.clone();
        let holding = Holding::new(path);
        std::thread::Builder::new().name("read-ahead".into()).spawn(move || {
            fill(source, len, &theirs);
            // The file is closed (`fill` took it): an eject can go on.
            drop(holding);
        })?;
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
pub(super) mod tests;
