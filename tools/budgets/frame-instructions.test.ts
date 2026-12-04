import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'frame-instructions.sh');

// x86-64 Linux's dynamic loader, which lists what glibc made of the CPU.
const LD_SO = '/lib64/ld-linux-x86-64.so.2';

const views = Object.keys(JSON.parse(readFileSync('benchmarks/budgets/tui-instructions.json', 'utf8')).metrics);

// In place of cachegrind.sh: each view counts 1,000 times its name's length, and the view `UNSTEADY`
// names counts one more on each run after its first. Its profile, where CALLGRIND_OUT says, is the count,
// and the GLIBC_TUNABLES it's given go to $RUNS/tunables.
const fake = `#!/usr/bin/env bash
for a in "$@"; do case $a in LOCALLIBRARY_TUI_VIEW=*) view=\${a#*=} ;; GLIBC_TUNABLES=*) echo "\${a#*=}" > "$RUNS/tunables" ;; esac; done
n=$((\${#view} * 1000))
if [ "$view" = "$UNSTEADY" ] && ! mkdir "$RUNS/$view" 2>/dev/null; then n=$((n + 1)); fi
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
	it('tells glibc to leave its AVX2 string functions out', () => {
		measure('');

		expect(readFileSync(join(dir, 'tunables'), 'utf8').trim()).toMatch(/^glibc\.cpu\.hwcaps=.*-AVX2\b/);
	});
	// glibc ignores a feature it doesn't know, so check its own reading of the tunables. Only an x86-64
	// with AVX2, as CI's runners are, has anything to turn off.
	it.runIf(existsSync(LD_SO))('leaves glibc without AVX2 or its vector copies by those tunables', () => {
		measure('');

		const diagnostics = execFileSync(LD_SO, ['--list-diagnostics'], {
			encoding: 'utf8',
			env: { GLIBC_TUNABLES: readFileSync(join(dir, 'tunables'), 'utf8').trim() }
		});

		expect(diagnostics).toContain('x86.cpu_features.preferred.AVX_Fast_Unaligned_Load=0x0\n');
		expect(avx2(diagnostics)).toBe(false);
	});
});

/** Whether glibc's diagnostics show AVX2 on: bit 5 of CPUID leaf 7's EBX, among the features it uses. */
function avx2(diagnostics: string): boolean {
	const ebx = /^x86\.cpu_features\.features\[0x1\]\.active\[0x1\]=(0x[0-9a-f]+)$/m.exec(diagnostics)?.[1];

	if (ebx === undefined) throw new Error('glibc listed no CPUID leaf 7 features');

	return (Number(ebx) & (1 << 5)) !== 0;
}
