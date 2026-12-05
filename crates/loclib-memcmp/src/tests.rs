use std::ffi::{c_int, c_void};

use super::{bcmp, memcmp};

fn ours(a: &[u8], b: &[u8]) -> c_int {
    assert_eq!(a.len(), b.len());
    // SAFETY: both are `a.len()` bytes.
    unsafe { memcmp(a.as_ptr().cast(), b.as_ptr().cast(), a.len()) }
}

fn ours_bcmp(a: &[u8], b: &[u8]) -> c_int {
    assert_eq!(a.len(), b.len());
    // SAFETY: both are `a.len()` bytes.
    unsafe { bcmp(a.as_ptr().cast(), b.as_ptr().cast(), a.len()) }
}

/// libc's own memcmp: the next one after this binary's, which shadows it.
fn platforms(a: &[u8], b: &[u8]) -> c_int {
    type Memcmp = unsafe extern "C" fn(*const c_void, *const c_void, usize) -> c_int;
    // SAFETY: a C string, and RTLD_NEXT looks past this binary.
    let found = unsafe { libc::dlsym(libc::RTLD_NEXT, c"memcmp".as_ptr()) };
    assert!(!found.is_null(), "libc has no memcmp");
    // SAFETY: libc's memcmp has this signature.
    let platform: Memcmp = unsafe { std::mem::transmute(found) };
    // SAFETY: both are `a.len()` bytes.
    unsafe { platform(a.as_ptr().cast(), b.as_ptr().cast(), a.len()) }
}

#[test]
fn equal_bytes_compare_equal_at_every_length() {
    // Two copies, so the compares read two buffers.
    let bytes: Vec<u8> = (0..=40).collect();
    let copy = bytes.clone();
    for n in 0..=bytes.len() {
        assert_eq!(ours(&bytes[..n], &copy[..n]), 0, "{n} bytes");
        assert_eq!(ours_bcmp(&bytes[..n], &copy[..n]), 0, "{n} bytes");
    }
}

#[test]
fn nothing_compares_equal_whatever_the_pointers() {
    // SAFETY: no byte is read when the length is 0.
    assert_eq!(unsafe { memcmp(std::ptr::dangling(), std::ptr::dangling(), 0) }, 0);
}

#[test]
fn the_first_differing_byte_orders_them_as_unsigned() {
    // In the first word, past it in a later word, and in the tail after the words.
    for at in [0, 5, 7, 8, 13, 16, 17, 19] {
        let low = vec![b'a'; 20];
        let mut high = low.clone();
        high[at] = 0x80;
        assert!(ours(&low, &high) < 0, "byte {at}");
        assert!(ours(&high, &low) > 0, "byte {at}");
        assert_ne!(ours_bcmp(&low, &high), 0, "byte {at}");
    }
}

#[test]
fn a_later_byte_never_outweighs_an_earlier_one() {
    // Within one word and within the tail: the first byte decides, not the larger later one.
    assert!(ours(&[1, 0xff, 0, 0, 0, 0, 0, 0], &[2, 0, 0, 0, 0, 0, 0, 0]) < 0);
    assert!(ours(&[0, 0, 0, 0, 0, 0, 0, 0, 1, 0xff], &[0, 0, 0, 0, 0, 0, 0, 0, 2, 0]) < 0);
}

/// Bytes drawn alike or not, with a shared start so they often differ late.
#[hegel::test(test_cases = 500)]
fn prop_memcmp_orders_as_libcs_does(tc: hegel::TestCase) {
    use hegel::generators as gs;
    let start: Vec<u8> = tc.draw(gs::binary().max_size(24));
    let n = tc.draw(gs::integers::<usize>().max_value(24));
    let a: Vec<u8> = start.iter().copied().chain(tc.draw(gs::binary().min_size(n).max_size(n))).collect();
    let b: Vec<u8> = start.iter().copied().chain(tc.draw(gs::binary().min_size(n).max_size(n))).collect();
    assert_eq!(ours(&a, &b).signum(), platforms(&a, &b).signum(), "{a:?} {b:?}");
    assert_eq!(ours_bcmp(&a, &b) == 0, platforms(&a, &b) == 0, "{a:?} {b:?}");
}
