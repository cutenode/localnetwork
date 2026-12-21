import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const hasValgrind = (() => {
	try {
		execFileSync('valgrind', ['--version'], { stdio: 'ignore' });

		return true;
	} catch {
		return false;
	}
})();

// `env` prints its environment, so what it runs grows with the environment's size. Where valgrind runs:
// Linux, as in CI's tools tests, not macOS.
//
// Each run of the script compiles its getrandom library and starts valgrind: half a second on a CI
// runner, up to three times that with other test files running beside it, and more for the file's
// first run. Three runs in one test went past vitest's 5 s (LOC-1584), so no test or hook makes more
// than one: a comparison's first run is made in a hook before its test, and the count of `env`
// several tests compare against is made once.
describe.runIf(hasValgrind)('cachegrind.sh', () => {
	const script = join(import.meta.dirname, 'cachegrind.sh');

	const counted = (pad: string, ...args: string[]) =>
		execFileSync(script, args, {
			encoding: 'utf8',
			env: { ...process.env, PAD: pad },
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();

	// A program that takes two bytes of getrandom with `flags`, prints them to stderr and runs as many
	// steps as they say: two runs on real random bytes would agree once in 65,536.
	const randomProgram = (dir: string, flags: string) => {
		const program = join(dir, flags);

		execFileSync('cc', ['-O0', '-o', program, '-x', 'c', '-'], {
			input: `#include <stdio.h>\n#include <sys/random.h>\nint main(void) { unsigned short n; volatile unsigned s = 0; getrandom(&n, sizeof n, ${flags}); fprintf(stderr, "drew %u\\n", n); for (unsigned i = 0; i < n; i++) s += i; return 0; }\n`
		});

		return program;
	};

	let envCount: string;
	let dir: string;

	beforeAll(() => {
		envCount = counted('', '/usr/bin/env');
		dir = mkdtempSync(join(tmpdir(), 'cachegrind-'));
	});

	afterAll(() => rmSync(dir, { recursive: true }));

	it("counts the same whatever environment it's run from", () => {
		expect(envCount).toMatch(/^\d+$/);
		expect(counted('x'.repeat(10), '/usr/bin/env')).toBe(envCount);
	});
	describe("a program seeded as std's hash tables are", () => {
		let program: string;
		let first: string;

		beforeAll(() => {
			program = randomProgram(dir, 'GRND_INSECURE');
			first = counted('', program);
		});

		it('counts the same on every run', () => {
			expect(counted('', program)).toBe(first);
		});
	});
	describe('any other getrandom request', () => {
		const drew = (program: string) => /drew (\d+)/.exec(spawnSync(script, [program], { encoding: 'utf8' }).stderr)?.[1];
		let program: string;
		let first: string | undefined;

		beforeAll(() => {
			program = randomProgram(dir, '0');
			first = drew(program);
		});

		it('still gets real random bytes', () => {
			expect(first).toMatch(/^\d+$/);
			expect(drew(program)).not.toBe(first);
		});
	});
	it('runs the command with one rayon worker and one malloc arena', () => {
		const printed = spawnSync(script, ['/bin/sh', '-c', 'env >&2'], { encoding: 'utf8' }).stderr;

		expect(printed).toContain('RAYON_NUM_THREADS=1\n');
		expect(printed).toContain('GLIBC_TUNABLES=glibc.malloc.arena_max=1\n');
	});
	it('passes on the variables given', () => {
		expect(Number(counted('', 'A=b', '/usr/bin/env'))).toBeGreaterThan(Number(envCount));
	});
	it('counts only what a function given runs', () => {
		const main = Number(counted('', '--toggle-collect=__libc_start_main*', '/usr/bin/env'));

		expect(main).toBeGreaterThan(0);
		expect(main).toBeLessThan(Number(envCount));
	});
	it('counts nothing for a function never run', () => {
		expect(counted('', '--toggle-collect=no_such_function', '/usr/bin/env')).toBe('0');
	});
});
