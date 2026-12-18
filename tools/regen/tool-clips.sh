#!/usr/bin/env bash
# The tool pages' share clips in apps/web/src/lib/tools/clips/, from recordings of the TUI (tools/clips/clips.test.ts checks them).
set -euo pipefail
node tools/clips/cli.ts
