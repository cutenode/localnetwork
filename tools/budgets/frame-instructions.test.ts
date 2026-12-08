import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'frame-instructions.sh');

const views = Object.keys(JSON.parse(readFileSync('benchmarks/budgets/tui-instructions.json', 'utf8')).metrics);

// In place of cachegrind.sh: each view counts 1,000 times its name's length, and the view `UNSTEADY`
// names counts one more on each run after its first. Its profile, where CALLGRIND_OUT says, is the count.
// The runs go at once, and the first is the one whose noclobber redirect creates $RUNS/<view>: that's
// an O_EXCL open, so exactly one run makes it. mkdir isn't: uutils' (Ubuntu 26.04's) can tell two
// racing runs that each made the directory, and then both count the same (LOC-1332).
const fake = `#!/usr/bin/env bash
for a in "$@"; do case $a in LOCALLIBRARY_TUI_VIEW=*) view=\${a#*=} ;; esac; done
n=$((\${#view} * 1000))
if [ "$view" = "$UNSTEADY" ] && ! (set -C && : >"$RUNS/$view") 2>/dev/null; then n=$((n + 1)); fi
echo "$n" > "\${CALLGRIND_OUT:-/dev/null}"
echo "$n"
`;

describe('frame-instructions.sh', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'frames-'));
		writeFileSync(join(dir, 'cachegrind'), fake);
		chmodSync(join(dir, 'cachegrind'), 0o755);
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	const measure = (unsteady: string, runs?: string, profiles?: string) =>
		execFileSync(script, ['unit', '10', 'tui-instructions', dir, ...(runs ? [runs] : [])], {
			encoding: 'utf8',
			env: { ...process.env, CACHEGRIND: join(dir, 'cachegrind'), RUNS: dir, UNSTEADY: unsteady, PROFILES: profiles },
			stdio: ['ignore', 'pipe', 'pipe']
		});

	const measured = () => JSON.parse(readFileSync(join(dir, 'tui-instructions.json'), 'utf8'));
	const each = Object.fromEntries(views.map((view) => [view, view.length * 100]));

	it('writes each view a frame when its runs agree', () => {
		measure('', '2');

		expect(measured()).toEqual(each);
	});
	it('fails, naming the view and its counts, when its runs differ', () => {
		expect(() => measure('drives', '2')).toThrow(
			/drives: runs of one binary counted (6000, 6001|6001, 6000) instructions/
		);
		expect(existsSync(join(dir, 'tui-instructions.json'))).toBe(false);
	});
	it('keeps the profiles of a view whose runs differ, and only those', () => {
		const profiles = join(dir, 'profiles');

		expect(() => measure('drives', '2', profiles)).toThrow(/drives: runs of one binary counted/);
		expect(readdirSync(profiles).sort()).toEqual(['drives.0.callgrind', 'drives.1.callgrind']);
		const kept = readdirSync(profiles).map((f) => readFileSync(join(profiles, f), 'utf8').trim());
		expect(kept.sort()).toEqual(['6000', '6001']);
	});
	it('keeps no profiles when each view counts the same in every run', () => {
		const profiles = join(dir, 'profiles');
		measure('', '2', profiles);

		expect(readdirSync(profiles)).toEqual([]);
	});
	it('counts each view once unless told more', () => {
		measure('drives');

		expect(measured()).toEqual(each);
	});
});
