#!/usr/bin/env bash
# What benchmarks/budgets/' pull-request areas hold, from a test archive of the workspace: what
# everyday operations and a frame of the player allocate, what writing a library asks of the
# filesystem, and a frame's instructions in the archive's debug build. Run from the root of the
# checkout the archive was built in, so the paths the counts include are the same for each commit.
#   measure-archive.sh <archive> <measured-dir>
set -euo pipefail
archive=$1 measured=$2

extract=$(mktemp -d)
# Gigabytes of test binaries, and the noise job measures five times on one runner (LOC-1357).
trap 'rm -rf "$extract"' EXIT
mkdir -p "$measured"
# The archive's binaries are built for coverage, and each one nextest runs, if only to list its tests,
# would leave a profile in its package's folder. One under plugins/ reruns locallibrary's build script,
# which rebuilds the CLI in the next release build (LOC-1357).
LLVM_PROFILE_FILE=/dev/null LOCALLIBRARY_BUDGETS_OUT=$measured cargo nextest run --archive-file "$archive" --extract-to "$extract" \
  -E 'binary(counters) | binary(export_counters) | test(/tui::frames::tests::/)'
# So a pure CPU slowdown shows on the pull request and doesn't wait for the weekly release-profile
# run. Unoptimised and built for coverage, these only compare one build's frame with another's.
# Cargo 1.100 keeps each build unit in a folder of its own (build/<package>/<hash>/out), and the
# cargo before it put test binaries in deps. A base from before the move is built with that one.
shopt -s nullglob
unit=("$extract"/target/debug/build/locallibrary/*/out/unit-* "$extract"/target/debug/deps/unit-*)
"$(dirname "$0")/frame-instructions.sh" "${unit[0]}" 200 tui-debug-instructions "$measured"
