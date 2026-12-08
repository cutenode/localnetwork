//! `memcmp` and `bcmp` whose instruction count depends only on the bytes compared, for the
//! locallibrary frame test's binary, which links this crate in place of libc's (see the README).
//! Linux only: macOS and Windows keep their own, and MinGW's would clash.
#![cfg(target_os = "linux")]
// Keeps the crate out of LTO, which would make the two functions local to the binary and drop them,
// and keeps LLVM from turning the loops below back into calls to memcmp.
#![no_builtins]

use std::ffi::{c_int, c_void};

/// # Safety
/// `a` and `b` are readable for `n` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn memcmp(a: *const c_void, b: *const c_void, n: usize) -> c_int {
    unsafe { compare(a.cast(), b.cast(), n) }
}

/// # Safety
/// `a` and `b` are readable for `n` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn bcmp(a: *const c_void, b: *const c_void, n: usize) -> c_int {
    unsafe { compare(a.cast(), b.cast(), n) }
}

/// The first `n` bytes of `a` against `b`'s, as unsigned bytes: a word a step, then a byte a step,
/// one compare each, so the count depends on `n` and where they first differ and never on their
/// addresses. Never a slice `==` here: that's a call to `memcmp`.
unsafe fn compare(a: *const u8, b: *const u8, n: usize) -> c_int {
    let mut i = 0;
    while i + 8 <= n {
        // SAFETY: `i + 8 <= n`, and the caller vouches for `n` bytes.
        let (x, y) = unsafe { (a.add(i).cast::<u64>().read_unaligned(), b.add(i).cast::<u64>().read_unaligned()) };
        if x != y {
            // Big-endian, the first byte is the most significant, so the words order as their bytes do.
            return if u64::from_be(x) < u64::from_be(y) { -1 } else { 1 };
        }
        i += 8;
    }
    while i < n {
        // SAFETY: `i < n`.
        let (x, y) = unsafe { (*a.add(i), *b.add(i)) };
        if x != y {
            return c_int::from(x) - c_int::from(y);
        }
        i += 1;
    }
    0
}

#[cfg(test)]
mod tests;
