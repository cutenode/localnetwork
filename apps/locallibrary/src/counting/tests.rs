use std::alloc::{Layout, alloc, dealloc, realloc};

use super::Frames;

/// While frames are drawn, every block is aligned as asked, keeps its bytes through a realloc and
/// after the frames end, and doesn't overlap another; blocks the system gave (alignment past a
/// page) and the chunks' blocks are both let go of without harm once the frames end. Each case runs
/// in a process of its own under nextest, as the frame tests do: `Frames` is one at a time.
#[hegel::test(test_cases = 100)]
fn prop_frames_blocks_are_aligned_apart_and_keep_their_bytes(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let frames = Frames::start();
    let count = tc.draw(gs::integers::<u8>().min_value(1).max_value(24));
    let mut blocks: Vec<(*mut u8, Layout)> = Vec::new();
    for fill in 0..count {
        frames.make_room();
        let size = tc.draw(gs::integers::<usize>().min_value(1).max_value(64 << 10));
        // Up to twice a page, past which the system's allocator gives the block.
        let align = 1 << tc.draw(gs::integers::<u32>().max_value(13));
        let layout = Layout::from_size_align(size, align).unwrap();
        // SAFETY: a non-zero size.
        let mut block = unsafe { alloc(layout) };
        assert!(!block.is_null(), "{layout:?}");
        assert_eq!(block.addr() % align, 0, "{layout:?}");
        // SAFETY: `size` bytes of it are ours.
        unsafe { block.write_bytes(fill, size) };
        let mut layout = layout;
        if tc.draw(gs::booleans()) {
            let grown = tc.draw(gs::integers::<usize>().min_value(1).max_value(64 << 10));
            // SAFETY: the block and its layout, and a non-zero size.
            block = unsafe { realloc(block, layout, grown) };
            assert!(!block.is_null());
            assert_eq!(block.addr() % align, 0);
            // SAFETY: the bytes both sizes have are ours.
            assert!((0..size.min(grown)).all(|i| unsafe { *block.add(i) } == fill), "realloc lost bytes");
            // SAFETY: the rest of it is ours too.
            unsafe { block.write_bytes(fill, grown) };
            layout = Layout::from_size_align(grown, align).unwrap();
        }
        blocks.push((block, layout));
    }
    let mut spans: Vec<(usize, usize)> = blocks.iter().map(|(b, l)| (b.addr(), b.addr() + l.size())).collect();
    spans.sort_unstable();
    assert!(spans.windows(2).all(|w| w[0].1 <= w[1].0), "blocks overlap: {spans:?}");
    drop(frames);
    for (fill, (block, layout)) in (0..count).zip(blocks) {
        // SAFETY: each block's bytes are ours until it's let go of.
        assert!((0..layout.size()).all(|i| unsafe { *block.add(i) } == fill), "a block lost its bytes");
        // SAFETY: the block and the layout it has now.
        unsafe { dealloc(block, layout) };
    }
}
