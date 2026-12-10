import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BUNDLED, type Report, bundled, run } from './audit.ts';

const advisory = (id: string, module_name: string, ...paths: string[]) => ({
	[id]: { github_advisory_id: id, module_name, severity: 'high', title: 'a hole', findings: [{ paths }] }
});

const report: Report = {
	advisories: {
		...advisory('GHSA-kit', 'cookie', 'apps__web>@atproto/dev-env>cookie', 'apps__web>@sveltejs/kit>cookie'),
		...advisory('GHSA-svelte', 'svelte', 'apps__web>svelte'),
		...advisory('GHSA-dev', 'tar', 'apps__web>@jazzer.js/core>cmake-js>tar'),
		...advisory('GHSA-near', 'sveltex', 'apps__web>sveltex')
	}
};

describe('bundled', () => {
	it('reports an advisory that reaches the app through a bundled package, by the first such path', () => {
		expect(bundled(report, ['svelte', '@sveltejs/kit'])).toEqual([
			'high GHSA-kit: cookie, a hole (apps__web>@sveltejs/kit>cookie)',
			'high GHSA-svelte: svelte, a hole (apps__web>svelte)'
		]);
	});

	it('leaves out what only the dev tooling, or a package with a longer name, brings', () => {
		expect(bundled(report, ['@sveltejs/kit'])).toEqual([
			'high GHSA-kit: cookie, a hole (apps__web>@sveltejs/kit>cookie)'
		]);
		expect(bundled({ advisories: {} }, BUNDLED)).toEqual([]);
	});
});

describe('run', () => {
	let dir: string;

	// A stand-in for pnpm that prints `stdout` and fails, as pnpm audit does when anything has an advisory.
	const pnpm = (stdout: string) => {
		writeFileSync(join(dir, 'report'), stdout);
		writeFileSync(
			join(dir, 'pnpm'),
			`#!/bin/sh\n[ "$*" = "audit --json" ] || exit 9\n/bin/cat "${join(dir, 'report')}"\nexit 1\n`
		);
		chmodSync(join(dir, 'pnpm'), 0o755);
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'audit-'));
	});
	afterEach(() => rmSync(dir, { recursive: true }));

	it('fails on an advisory in a bundled package', () => {
		pnpm(JSON.stringify(report));

		expect(run([], { PATH: dir })).toEqual({
			lines: [
				'high GHSA-kit: cookie, a hole (apps__web>@sveltejs/kit>cookie)',
				'high GHSA-svelte: svelte, a hole (apps__web>svelte)'
			],
			ok: false
		});
	});

	it("passes when only the dev tooling's packages have advisories", () => {
		pnpm(JSON.stringify({ advisories: advisory('GHSA-dev', 'tar', 'apps__web>@jazzer.js/core>cmake-js>tar') }));

		expect(run([], { PATH: dir })).toEqual({ lines: [], ok: true });
	});

	it.each(['ERR_PNPM_AUDIT_BAD_RESPONSE', '{"error":{"code":"ERR_PNPM_AUDIT_BAD_RESPONSE"}}'])(
		'fails when pnpm gives no report: %s',
		(stdout) => {
			pnpm(stdout);

			expect(run([], { PATH: dir })).toEqual({ lines: [`pnpm audit gave no report: ${stdout}`], ok: false });
		}
	);

	it('takes no arguments', () => {
		expect(run(['--prod'])).toEqual({ lines: ['usage: cli.ts'], ok: false });
	});
});

describe('BUNDLED', () => {
	const root = join(import.meta.dirname, '../..');

	// SAFETY: apps/web/package.json always has devDependencies.
	const { devDependencies } = JSON.parse(readFileSync(join(root, 'apps/web/package.json'), 'utf8')) as {
		devDependencies: Record<string, string>;
	};

	// Only the stories import Storybook, and its play helpers (src/lib/tui/play.ts) are theirs.
	const storiesOnly = new Set(['storybook']);

	// The package each module the app's code imports a value from is in, from its source files outside the tests and stories.
	const imported = () => {
		const files = execFileSync('git', ['ls-files', 'apps/web/src'], { cwd: root, encoding: 'utf8' })
			.split('\n')
			.filter((file) => /\.(ts|js|svelte)$/.test(file) && !/\.(test|stories)\.|\/testing\//.test(file));

		const source = files.map((file) => readFileSync(join(root, file), 'utf8')).join('\n');

		const specifiers = source.matchAll(
			/(?:^\s*(?:import|export)\s+(?!type\s)(?:[^'"]*?\s+from\s+)?|import\()['"]([^'"]+)['"]/gm
		);

		// A scoped package's name is its first two segments.
		const packageOf = (specifier: string) =>
			specifier
				.split('/')
				.slice(0, specifier.startsWith('@') ? 2 : 1)
				.join('/');

		return new Set([...specifiers].map(([, specifier]) => packageOf(specifier)));
	};

	it("names every devDependency the app's code imports, and only devDependencies", () => {
		const shipped = [...imported()].filter((name) => name in devDependencies && !storiesOnly.has(name));

		// Past adapter-node and the generated lexicon types' import, which no tracked file holds.
		expect(BUNDLED.slice(2)).toEqual(shipped.toSorted());
		expect(BUNDLED.filter((name) => !(name in devDependencies))).toEqual([]);
	});
});
