#!/usr/bin/env bash
# Instructions of a frame of the player, for each view <area>'s budget lists: what the frame test's
# `frame`, its draw, runs on its thread over <frames> frames, under callgrind. That leaves out reading
# the fixture, the clock its workers' waits poll and the audio each frame reads, which all depend on
# timing. With <runs> over 1, each view is counted that many times, in a run of the binary each, and
# the counts have to agree: if they don't, something besides the frames' input moves the count, and
# no allowance can tell a change from it (LOC-1187). With PROFILES set, the callgrind profiles of a
# view whose runs differ stay in that directory as <view>.<run>.callgrind, for callgrind_annotate to
# tell where they part; the other views' go. Run from the repository's root, it writes
# <measured-dir>/<area>.json. The binary needs its symbols, to find `frame` by name. CACHEGRIND
# stands in for cachegrind.sh in its tests.
#   frame-instructions.sh <unit-test-binary> <frames> <area> <measured-dir> [<runs>]
set -euo pipefail
unit=$1 frames=$2 area=$3 measured=$4 runs=${5:-1}
cachegrind=${CACHEGRIND:-$(dirname "$0")/cachegrind.sh}
profiles=${PROFILES:-}
[ -z "$profiles" ] || mkdir -p "$profiles"

# Only the variables given reach the test, so the frame test doesn't write its tui.json over the
# budgets job's, and LLVM_PROFILE_FILE keeps a binary from the coverage archive from leaving a profile
# in the checkout. GLIBC_TUNABLES has glibc pick its SSE2 string functions over the AVX2 ones. AVX2's
# memcmp reads a whole 32-byte vector for a shorter compare unless either buffer is in its page's last
# 32 bytes, so a frame comparing paths made while the player was set up counted 4 instructions more
# or fewer a compare, by where its worker threads' allocations had left them (LOC-1187). SSE2's count
# depends only on the lengths, the bytes and the alignment within 16, which malloc fixes.
view_instructions() {
  out=/dev/null
  [ -z "$profiles" ] || out=$profiles/$1.$2.callgrind
  instructions=$(CALLGRIND_OUT=$out "$cachegrind" --toggle-collect='*::tui::frames::tests::frame' \
    GLIBC_TUNABLES=glibc.cpu.hwcaps=-AVX2,-AVX_Fast_Unaligned_Load \
    LOCALLIBRARY_TUI_VIEW="$1" LOCALLIBRARY_TUI_FRAMES="$frames" LLVM_PROFILE_FILE=/dev/null \
    "$unit" --exact tui::frames::tests::frames_allocate_what_their_budgets_say)
  echo "$1 $instructions"
}

# A view at a time: reading the fixture takes most of a debug binary's run, and what's counted
# doesn't depend on what else the machine is running. SHELLOPTS carries `set -e`.
export SHELLOPTS unit frames cachegrind profiles
export -f view_instructions
counted=$(jq -r --argjson runs "$runs" '.metrics | keys_unsorted[] as $view | range($runs) | "\($view) \(.)"' \
  "benchmarks/budgets/$area.json" |
  xargs -P 0 -I {} bash -c "view_instructions {}" |
  jq -Rn '[inputs | split(" ") | {view: .[0], n: (.[1] | tonumber)}] | group_by(.view)')
if [ -n "$profiles" ]; then
  jq -r '.[] | select(map(.n) | unique | length == 1) | .[0].view' <<<"$counted" |
    while read -r view; do rm -f "$profiles/$view".*.callgrind; done
fi
differ=$(jq -r '.[] | select(map(.n) | unique | length > 1) |
  "::error title=A frame counted differently::\(.[0].view): runs of one binary counted \(map(.n) | join(", ")) instructions"' <<<"$counted")
if [ -n "$differ" ]; then
  echo "$differ" >&2
  exit 1
fi
jq --argjson frames "$frames" 'map({(.[0].view): (.[0].n / $frames | floor)}) | add' <<<"$counted" >"$measured/$area.json"
