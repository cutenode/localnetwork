// The binary's unit tests: its source, built as an integration test (see the `unit` test in
// Cargo.toml). Modules resolve from this folder, as they do from main.rs.
include!("main.rs");

/// Counts what's allocated, for what `tui/frames/tests.rs` holds to `benchmarks/budgets/tui.json`
/// (`crates/locallibrary/tests/counters.rs` does the same for the library). Only in this binary:
/// the shipped one uses the system's allocator, uncounted.
///
/// While a [`Frames`] is held, its thread's blocks come from chunks of their own, each block on a
/// 64-byte line of its own, and nothing that thread frees goes back to the system. The system's
/// allocator does work that depends on everything allocated and freed before, and setting the
/// player up allocates from worker threads in whatever order they run, so the same frames counted
/// up to 2,700 instructions more or fewer a frame from one run to the next, all of it in malloc,
/// free and memcpy (LOC-1187). From the chunks, a frame's blocks take the same instructions and
/// the same alignments every run.
mod counting {
    use std::alloc::{GlobalAlloc, Layout, System};
    use std::cell::Cell;
    use std::ptr::{NonNull, null_mut};
    use std::sync::atomic::{AtomicPtr, AtomicU64, AtomicUsize, Ordering};

    pub static ALLOCATIONS: AtomicU64 = AtomicU64::new(0);
    pub static BYTES: AtomicU64 = AtomicU64::new(0);

    /// What a chunk holds, and how many there can be: 1 GiB, past what 600 frames of any view take.
    const CHUNK: usize = 16 << 20;
    const MOST_CHUNKS: usize = 64;
    /// Where each block starts: a cache line, past what memcpy and memset align to.
    const LINE: usize = 64;
    /// A chunk starts on a page, so a block's alignment up to this is its offset's.
    const PAGE: usize = 4096;
    /// What [`Frames::make_room`] leaves free for a frame: many times what any frame allocates.
    #[cfg(feature = "tui")]
    const ROOM: usize = 4 << 20;

    static CHUNKS: [AtomicPtr<u8>; MOST_CHUNKS] = [const { AtomicPtr::new(null_mut()) }; MOST_CHUNKS];
    static FILLED: AtomicUsize = AtomicUsize::new(0);
    /// Bytes handed out of the last chunk.
    static USED: AtomicUsize = AtomicUsize::new(0);
    #[cfg(feature = "tui")]
    static HELD: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

    thread_local! {
        static IN_FRAMES: Cell<bool> = const { Cell::new(false) };
    }

    /// Frames drawn while this is held, on its thread, allocate from the chunks. One at a time.
    #[cfg(feature = "tui")]
    pub struct Frames(());

    #[cfg(feature = "tui")]
    impl Frames {
        pub fn start() -> Frames {
            assert!(!HELD.swap(true, Ordering::Acquire), "frames are already being drawn");
            IN_FRAMES.set(true);
            Frames(())
        }

        /// Starts a chunk now if the last one has less than [`ROOM`] left, so a frame drawn next
        /// doesn't start one: that asks the system's allocator, whose work depends on the heap.
        pub fn make_room(&self) {
            if FILLED.load(Ordering::Relaxed) == 0 || USED.load(Ordering::Relaxed) + ROOM > CHUNK {
                // A chunk the system can't give is the next allocation's failure to report.
                let _ = new_chunk();
            }
        }
    }

    #[cfg(feature = "tui")]
    impl Drop for Frames {
        fn drop(&mut self) {
            IN_FRAMES.set(false);
            HELD.store(false, Ordering::Release);
        }
    }

    fn in_chunks(ptr: *mut u8) -> bool {
        CHUNKS[..FILLED.load(Ordering::Acquire)].iter().any(|c| {
            let start = c.load(Ordering::Relaxed).addr();
            (start..start + CHUNK).contains(&ptr.addr())
        })
    }

    /// A chunk of its own for the blocks that follow, or null when the system has none to give.
    /// Only the thread holding `Frames` calls this, so it doesn't race.
    fn new_chunk() -> *mut u8 {
        let filled = FILLED.load(Ordering::Relaxed);
        // SAFETY: CHUNK and PAGE make a valid, non-zero layout.
        let layout = unsafe { Layout::from_size_align_unchecked(CHUNK, PAGE) };
        let chunk = if filled < MOST_CHUNKS { unsafe { System.alloc(layout) } } else { null_mut() };
        if !chunk.is_null() {
            CHUNKS[filled].store(chunk, Ordering::Relaxed);
            FILLED.store(filled + 1, Ordering::Release);
            USED.store(0, Ordering::Relaxed);
        }
        chunk
    }

    /// A block for `layout`: from the chunks while frames are drawn on this thread, else the system's.
    unsafe fn take(layout: Layout) -> *mut u8 {
        if !IN_FRAMES.get() || layout.size() > CHUNK || layout.align() > PAGE {
            return unsafe { System.alloc(layout) };
        }
        // Only the thread holding `Frames` gets here, so these don't race.
        let filled = FILLED.load(Ordering::Relaxed);
        let at = USED.load(Ordering::Relaxed).next_multiple_of(layout.align().max(LINE));
        let fits = filled > 0 && at + layout.size() <= CHUNK;
        let chunk = if fits { CHUNKS[filled - 1].load(Ordering::Relaxed) } else { new_chunk() };
        // A chunk the system couldn't give is this block's failure.
        let Some(chunk) = NonNull::new(chunk) else { return null_mut() };
        let at = if fits { at } else { 0 };
        USED.store(at + layout.size(), Ordering::Relaxed);
        // SAFETY: `at + size` is within the chunk.
        unsafe { chunk.add(at).as_ptr() }
    }

    /// The system's allocator, or the frames' chunks, counting what's asked of it.
    pub struct Counting;

    // SAFETY: a block from the chunks is aligned and in bounds of a live allocation that's never
    // freed, and no two blocks overlap; every other block is the system's, and goes back to it
    // unless it's freed while frames are drawn on its thread, when it's kept for good.
    unsafe impl GlobalAlloc for Counting {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
            BYTES.fetch_add(layout.size() as u64, Ordering::Relaxed);
            unsafe { take(layout) }
        }

        unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
            // While frames are drawn, freeing a system block would do work that depends on the heap.
            if !IN_FRAMES.get() && !in_chunks(ptr) {
                unsafe { System.dealloc(ptr, layout) }
            }
        }

        unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
            ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
            BYTES.fetch_add(new_size as u64, Ordering::Relaxed);
            if !IN_FRAMES.get() && !in_chunks(ptr) {
                return unsafe { System.realloc(ptr, layout, new_size) };
            }
            // SAFETY: `GlobalAlloc::realloc` promises a valid layout of `new_size` at this alignment.
            let grown = unsafe { Layout::from_size_align_unchecked(new_size, layout.align()) };
            let Some(new) = NonNull::new(unsafe { take(grown) }) else { return null_mut() };
            unsafe {
                std::ptr::copy_nonoverlapping(ptr, new.as_ptr(), layout.size().min(new_size));
                self.dealloc(ptr, layout);
            }
            new.as_ptr()
        }
    }

    #[cfg(all(test, feature = "tui"))]
    mod tests;
}

#[global_allocator]
static COUNTING: counting::Counting = counting::Counting;

// A pretend data server, standing in for Local Network's directory too, and an account signed in
// to it, as the library's own tests have them: one copy for every unit test that signs in.
#[cfg(feature = "account")]
#[path = "../../../crates/locallibrary/tests/support/mock_pds.rs"]
mod mock_pds;
#[cfg(feature = "account")]
#[path = "../../../crates/locallibrary/tests/support/session.rs"]
mod session;
// The binary's byte compares, std's and its dependencies' included, go to this crate's memcmp and
// bcmp, whose count doesn't depend on where the bytes sit (LOC-1187, crates/loclib-memcmp). Named so
// the linker takes it: nothing calls it by name.
#[cfg(target_os = "linux")]
extern crate loclib_memcmp;
