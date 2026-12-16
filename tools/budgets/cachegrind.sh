#!/usr/bin/env bash
# The instructions <command> runs under cachegrind, which counts them exactly, with no environment but
# the <name>=<value> pairs given and a fixed PATH. The environment's size moves where the stack starts,
# and so how aligned the buffers glibc's string functions copy and search are: the same binary's
# `--version` counted 4,516 fewer with 8 more bytes of environment, and 9,020 fewer with 10 more, and
# a CI run's environment holds its branch names and ids (LOC-830). With --toggle-collect, only the
# instructions <function> and what it calls run on its thread count, under callgrind, which can tell
# them apart. The command's output is dropped and what it and valgrind print to stderr goes on to stderr.
# Through cat, not /dev/stderr, which Linux won't open when stderr is a socket, as Node's pipes are.
# CALLGRIND_OUT keeps callgrind's profile in that file, for frame-instructions.sh to keep runs that differ.
#
# The command runs the same way every time, so one binary counts the same on every run (LOC-1530):
# getrandom gives the same bytes to std's hash table seeds, which ask with GRND_INSECURE, as the
# tables probe by the seed; rayon runs one worker and glibc's malloc one arena; and valgrind hands
# its lock to threads in turn rather than to whichever the kernel woke first. Each of them changed
# how the heap was laid out or how far a lookup probed from one run to the next. Runs of the CLI's
# commands moved by up to 209,128 instructions without these and by up to 2,025 with them, what's
# left being when a thread that exited is joined. Any other getrandom request, for a uuid or a key,
# still gets real bytes: with the same bytes for all of them every uuid is the same, and code that
# draws until it gets a value it accepts never stops. The library sits in a folder of its own, whose
# name is as long every time, as the environment's size moves the count.
#   cachegrind.sh [--toggle-collect=<function>] [<name>=<value>...] <command> [<arg>...]
set -euo pipefail
tool=(--tool=cachegrind --cache-sim=no --cachegrind-out-file=/dev/null)
if [[ ${1:-} == --toggle-collect=* ]]; then
  tool=(--tool=callgrind --callgrind-out-file="${CALLGRIND_OUT:-/dev/null}" --collect-atstart=no "$1") && shift
fi
vars=()
while [[ ${1:-} == *=* ]]; do vars+=("$1") && shift; done
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
cc -shared -fPIC -O2 -o "$dir/getrandom.so" -x c - <<'EOF'
#include <string.h>
#include <sys/random.h>
#include <sys/syscall.h>
#include <unistd.h>
ssize_t getrandom(void *buf, size_t len, unsigned flags) {
  if (!(flags & GRND_INSECURE)) return syscall(SYS_getrandom, buf, len, flags);
  memset(buf, 7, len);
  return (ssize_t)len;
}
EOF
env -i PATH=/usr/bin:/bin LD_PRELOAD="$dir/getrandom.so" RAYON_NUM_THREADS=1 GLIBC_TUNABLES=glibc.malloc.arena_max=1 \
  "${vars[@]}" valgrind --fair-sched=yes "${tool[@]}" "$@" 2>&1 >/dev/null |
  tee >(cat >&2) | sed -n 's/.*I *refs: *//p' | tr -d ,
