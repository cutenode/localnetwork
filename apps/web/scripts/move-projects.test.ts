import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const run = promisify(execFile);

const script = join(import.meta.dirname, 'move-projects.ts');

const tsx = createRequire(import.meta.url).resolve('tsx/cli');

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), 'move-projects-script-'));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

// Run through tsx, as `pnpm projects:move` does, from an empty folder with no variables, so no .env signs it in.
describe('scripts/move-projects.ts', { timeout: 40_000 }, () => {
	it('refuses to run without --mixes, before it signs in', async () => {
		const result = await run(process.execPath, [tsx, script, '--apply'], {
			cwd: dir,
			env: { PATH: process.env.PATH },
			timeout: 30_000
		}).catch((error: { code: number; stderr: string }) => error);

		expect(result).toMatchObject({
			code: 1,
			stderr: expect.stringContaining('Name the file the moved projects are saved to with --mixes <file>')
		});
	});
});
