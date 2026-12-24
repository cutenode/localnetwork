#!/usr/bin/env bash
# What each locallibrary command prints with --json (apps/locallibrary/src/cli_schema/tests.rs checks it).
set -euo pipefail
LOCALLIBRARY_BLESS=1 cargo nextest run -p locallibrary --test unit -E 'test(/cli_schema::tests::/)'
