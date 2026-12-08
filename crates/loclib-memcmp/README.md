# loclib-memcmp

`memcmp` and `bcmp` for the locallibrary frame test's binary on Linux, in place of libc's. glibc's AVX2 `memcmp`, which CI's x86-64-v3 glibc always takes, counts more instructions when a buffer sits in its page's last 32 bytes, so a frame that compares paths made by worker threads counted differently from run to run (LOC-1187). These compare a word a step, then a byte a step, so a compare counts by its length and its bytes only.

The crate is `#![no_builtins]`, which keeps it out of LTO: inside it, the release build's LTO would make the two functions local and drop them, and std's compares would go to libc's again. On other systems the crate is empty.
