import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const repo = resolve(import.meta.dirname, '../..');

const workflow = parse(readFileSync(resolve(repo, '.github/workflows/railway-scheduled.yml'), 'utf8'));

const step = workflow.jobs.plan.steps.find((s: { id?: string }) => s.id === 'plan');

// The Railway CLI, as the step uses it: prints PLAN and, given --detailed-exit-code, exits with EXIT. Without the
// flag it exits 0 for pending changes too, as the real one does.
const bin = mkdtempSync(join(tmpdir(), 'railway-scheduled-'));

const output = join(bin, 'output');

afterAll(() => rmSync(bin, { recursive: true, force: true }));

writeFileSync(
	join(bin, 'railway'),
	[
		'#!/usr/bin/env node',
		'process.stdout.write(process.env.PLAN);',
		"const detailed = process.argv.slice(2).join(' ') === 'config plan --detailed-exit-code';",
		'const code = Number(process.env.EXIT);',
		'process.exit(detailed || code !== 2 ? code : 0);',
		''
	].join('\n')
);

chmodSync(join(bin, 'railway'), 0o755);

beforeEach(() => writeFileSync(output, ''));

/** Runs the workflow's own step as the runner does, with the CLI's plan and exit code, and reads its outputs. */
const run = (PLAN: string, EXIT: number, RAILWAY_TOKEN = 'token') => {
	const { status, stdout } = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], {
		encoding: 'utf8',
		env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: output, PLAN, EXIT: String(EXIT), RAILWAY_TOKEN }
	});

	// `name<<delimiter`, the value's lines, then the delimiter.
	const drift = /^drift<<(\w+)\n([\s\S]*?)\n\1\n/.exec(readFileSync(output, 'utf8'))?.[2];

	return { status, stdout, drift };
};

const PLAN = '~ service.localnetwork\n  ~ HAPPYVIEW_URL: «hidden» -> «hidden»';

describe("production's Railway config check", () => {
	it('passes with no drift when nothing would change', () => {
		expect(run('No changes.', 0)).toMatchObject({ status: 0, drift: undefined });
	});

	it('passes with the plan as drift when changes are pending', () => {
		expect(run(PLAN, 2)).toMatchObject({
			status: 0,
			drift: `Production differs from .railway/railway.ts. Applying the file would change:\n\n~~~\n${PLAN}\n~~~`
		});
	});

	it('fails with the CLI when the plan fails, and logs why', () => {
		expect(run('Unauthorized', 1)).toMatchObject({
			status: 1,
			stdout: 'Unauthorized\nrailway config plan exited 1\n',
			drift: undefined
		});
	});

	it('fails before planning when the token secret is missing', () => {
		expect(run(PLAN, 2, '')).toMatchObject({
			status: 1,
			stdout: "::error::The RAILWAY_READONLY_TOKEN secret isn't set\n",
			drift: undefined
		});
	});
});
