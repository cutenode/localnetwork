#!/usr/bin/env bash
# What benchmarks/budgets/' release areas hold, from a release build of the CLI on Linux: the names
# of the packages it links, the size of its binary and archive, and the instructions everyday
# commands and a frame of the player run under cachegrind, which counts them exactly, on the
# 3,886-track fixture. Builds first, which is a no-op when nothing changed since the last run. Run
# from the root of the checkout to measure; a build into another checkout's target sets
# CARGO_TARGET_DIR. `cli` measures the dist build alone and `frames` the frame test alone, each one
# release build, so CI runs them side by side; with neither it measures both.
#   measure-release.sh <measured-dir> [cli|frames]
set -euo pipefail
measured=$1
part=${2:-}
target=${CARGO_TARGET_DIR:-target}
mkdir -p "$measured"
# The CLI's package, by its manifest: a base measured in a checkout of its own with this script may
# be from before it was named `locallibrary` (it was `locallibrary-cli`).
cli=$(cargo metadata --no-deps --format-version 1 --locked |
  jq -r '.packages[] | select(.manifest_path | endswith("/apps/locallibrary/Cargo.toml")) | .name')

if [ "$part" != frames ]; then
# By name, whatever the version, so a new crate shows and a version bump doesn't. Without colour:
# CARGO_TERM_COLOR colours each repeat's `(*)`, which sed then doesn't take off.
cargo tree --color never --locked --target x86_64-unknown-linux-gnu -e normal,no-proc-macro -p "$cli" --prefix none |
  sed 's/ .*//' | sort -u | jq -R -s '{"locallibrary": split("\n")[:-1]}' > "$measured/deps.json"

cargo build --profile dist -p "$cli" --locked
# With the file's time and owner fixed, so the archive holds only the binary: the time it was built
# at alone moved one binary's archive by 20 bytes (LOC-1530).
tar -C "$target/dist" --mtime=@0 --owner=0 --group=0 --numeric-owner -cJf "$measured/archive.tar.xz" locallibrary
jq -n --argjson binary "$(wc -c < "$target/dist/locallibrary")" --argjson archive "$(wc -c < "$measured/archive.tar.xz")" \
  '{"locallibrary": $binary, "archive": $archive}' > "$measured/size-x86_64-unknown-linux-gnu.json"
rm "$measured/archive.tar.xz"

# The commands run on two copies of the fixture, with a home and a store of their own.
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
for drive in LARGE LARGE2; do
  mkdir -p "$scratch/volumes/$drive/PIONEER/rekordbox"
  cp crates/locallibrary/tests/fixtures/rekordcrate/large/export.pdb "$scratch/volumes/$drive/PIONEER/rekordbox/"
done
mkdir -p "$scratch/home"
counted() {
  "$(dirname "$0")/cachegrind.sh" LOCALLIBRARY_VOLUMES="$scratch/volumes" LOCALLIBRARY_STORE="$scratch/store" \
    HOME="$scratch/home" "$@" 2>/dev/null
}
# Plugins' checks off in that store, so the commands count locallibrary's own code. With one on,
# check and doctor start its plugin and page the whole library to it, which CI counted as about 460M
# of doctor's 710M instructions, moving by a million or more from one run to the next (LOC-836).
plugin_checks() {
  LOCALLIBRARY_VOLUMES="$scratch/volumes" LOCALLIBRARY_STORE="$scratch/store" HOME="$scratch/home" \
    "$target/dist/locallibrary" plugin checks "$@" 2>/dev/null
}
for check in $(plugin_checks --json | jq -r '.checks[] | select(.on) | "\(.plugin).\(.name)"'); do
  plugin_checks "$check" --off --yes >/dev/null
done
[[ $(plugin_checks --json | jq '[.checks[] | select(.on)] | length') == 0 ]] || { echo "couldn't turn the plugins' checks off" >&2; exit 1; }
# Each command's instructions less a run of /bin/true, which leaves out the loader's and libc's start.
# libc's start looks up the CPU's features and caches, which takes some thousands more instructions on
# some runners' CPUs than on others', so a base measured on one runner and a head on another differed by
# that much with the same code (LOC-827). The CPU goes in the log, to tell runners apart: its model, the
# features the kernel shows and what glibc made of them, which picks its string functions by them.
grep -m1 '^model name' /proc/cpuinfo || true
grep -m1 '^flags' /proc/cpuinfo || true
echo '::group::glibc cpu_features'
/lib64/ld-linux-x86-64.so.2 --list-diagnostics | grep '^x86\.cpu_features\.' || true
echo '::endgroup::'
start=$(counted /bin/true)
instructions() {
  echo $(($(counted "$target/dist/locallibrary" "$@") - start))
}
{
  echo "version $(instructions --version)"
  echo "drive_ls $(instructions drive ls)"
  echo "tracks_filter $(instructions tracks LARGE --filter 'bpm:120-130 -genre:techno')"
  echo "tracks_search $(instructions tracks LARGE --search house)"
  echo "tracks_sort $(instructions tracks LARGE --sort artist,title)"
  echo "diff $(instructions diff LARGE LARGE2)"
  echo "check $(instructions check LARGE LARGE2)"
  echo "doctor $(instructions doctor LARGE)"
} | jq -Rn '[inputs | split(" ") | {(.[0]): (.[1] | tonumber)}] | add' > "$measured/cli.json"
fi

[ "$part" != cli ] || exit 0
# A frame of the player, in the release profile, as dist's test binary would take a second fat LTO
# link. Unstripped, for frame-instructions.sh to find the frame by its name: the symbols aren't loaded
# when it runs, so it runs the same instructions. Each view is counted FRAME_RUNS times (2 unless
# set), and a frame that counts differently from one run to the next fails here; the debug count in
# measure-archive.sh draws the same frames, so once is enough there.
unit=$(CARGO_PROFILE_RELEASE_STRIP=false cargo test --release -p "$cli" --test unit --locked --no-run --message-format=json-render-diagnostics |
  jq -r 'select(.executable != null and .target.name == "unit") | .executable')
"$(dirname "$0")/frame-instructions.sh" "$unit" 600 tui-instructions "$measured" "${FRAME_RUNS:-2}"
