import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { crateSteps, verifyCrate } from './crate.ts';
import { copied, path, repo } from './fakes.ts';

const dir = mkdtempSync(join(tmpdir(), 'verify-crate-'));

afterAll(() => rmSync(dir, { recursive: true, force: true }));

// A scratch folder for the passes, so each run starts from none.
process.env.VERIFY_PASSES = join(dir, 'passes');

describe('crateSteps', () => {
	it("runs each of cargo's steps on the crate alone", () => {
		const cargo = crateSteps('locallibrary-plugin-discogs').filter((step) => /\bcargo (fmt|clippy|nextest)/.test(step));

		expect(cargo).toHaveLength(3);

		for (const step of cargo) expect(step).toContain(' -p locallibrary-plugin-discogs ');
	});

	it("holds its clippy to the branch's own lines, as the full run does", () => {
		expect(crateSteps('x')).toContain(
			'node tools/clippy/cli.ts cargo clippy -p x --all-targets --locked -- -D warnings'
		);
	});

	it('adds the workspace-wide checks that build nothing', () => {
		expect(crateSteps('x').slice(3)).toEqual(['cargo shear', 'pnpm policy']);
	});
});

describe('verifyCrate', () => {
	it("runs the crate's steps, then lists what the full verify:rust adds", () => {
		// In a small repository with the file the tool check reads CI's pins from, so the run snapshots
		// that and not this one.
		repo(copied('.github/workflows/locallibrary-ci.yml'));

		// A stand-in for the crate's steps, which would build it.
		const { lines, ok } = verifyCrate('x', path({ cargo: '', docker: '' }), ['exit 0']);

		expect(ok).toBe(true);
		expect(lines).toContain('verify:rust --package: every step passed');
		expect(lines).toContain('The full `pnpm verify:rust` also runs:');
		expect(lines).toContain(
			'  node tools/clippy/cli.ts cargo clippy --workspace --all-targets --locked -- -D warnings'
		);
		expect(lines).not.toContain('  cargo shear');
	});

	it('needs Docker for the policies', () => {
		expect(verifyCrate('x', path({ cargo: '' })).lines[0]).toBe(
			'verify:rust --package needs Docker: start Docker or OrbStack, which `pnpm policy` runs in'
		);
	});

	it("refuses a name that isn't a crate's", () => {
		expect(verifyCrate('x; rm -rf ~')).toEqual({ lines: ["x; rm -rf ~ isn't a crate name"], ok: false });
	});
});
