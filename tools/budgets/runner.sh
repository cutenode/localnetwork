#!/usr/bin/env bash
# What a budget measurement reads from the runner rather than the checkout, for the key it's saved
# under (tools/budgets/key.ts): the runner image, which fixes glibc, the system libraries and the
# compilers, the kernel, the Rust toolchain rustup picks here, and the full version of each tool
# named. Fails when any of them is missing, so a key never leaves one out.
#   runner.sh [<tool>...]
set -euo pipefail
# Each into a variable first: a failed command inside echo's arguments wouldn't stop the script.
kernel=$(uname -r)
rust=$(rustc -vV)
printf '%s\n' "image ${ImageOS:?} ${ImageVersion:?}" "kernel $kernel" "$rust"
for tool in "$@"; do
  version=$("$tool" --version)
  printf '%s\n' "$tool $version"
done
