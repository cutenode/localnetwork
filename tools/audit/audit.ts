// Advisories in the npm packages the website ships but declares as devDependencies, which `pnpm audit --prod`
// skips. adapter-node bundles every package the server imports into build/ except the app's `dependencies`
// (node_modules/@sveltejs/adapter-node/index.js), and Vite bundles the browser's, so these ship inside the build.
// Moving them to `dependencies` instead would have the server load them from node_modules, and bring
// @sveltejs/kit's peers (Vite and its Svelte plugin) into the image with them.
//
//   node tools/audit/cli.ts
import { spawnSync } from 'node:child_process';
import type { Outcome } from '../outcome.ts';

/**
 * The web app's devDependencies that ship. Not @atproto/lex, which the generated lexicon types import: the packages its
 * entry point loads are the app's own dependencies' too, so --prod audits them, and the rest of it is the `lex` CLI.
 */
export const BUNDLED = [
	// adapter-node's own server, which build/ runs.
	'@sveltejs/adapter-node',
	// What the app's code outside the tests and stories imports (audit.test.ts checks these).
	'@sveltejs/kit',
	'@xterm/addon-webgl',
	'@xterm/xterm',
	'asciinema-player',
	'marked',
	'marked-gfm-heading-id',
	'svelte'
];

/** The part of `pnpm audit --json`'s report this reads. */
export type Report = {
	advisories: Record<
		string,
		{
			github_advisory_id: string;
			module_name: string;
			severity: string;
			title: string;
			findings: { paths: string[] }[];
		}
	>;
};

/** A line for each advisory in `report` that reaches the web app through one of `packages`. */
export function bundled(report: Report, packages: string[]): string[] {
	const through = (path: string) =>
		packages.some((name) => path === `apps__web>${name}` || path.startsWith(`apps__web>${name}>`));

	return Object.values(report.advisories).flatMap(({ github_advisory_id, module_name, severity, title, findings }) => {
		const path = findings.flatMap(({ paths }) => paths).find(through);

		return path === undefined ? [] : [`${severity} ${github_advisory_id}: ${module_name}, ${title} (${path})`];
	});
}

/** Audits the whole lockfile with `env`'s PATH and fails on an advisory in BUNDLED's packages. */
export function run(args: string[], env = process.env): Outcome {
	if (args.length > 0) return { lines: ['usage: cli.ts'], ok: false };

	// pnpm audit fails whenever any package has an advisory, the dev tooling's included, so the report decides.
	const { stdout, stderr } = spawnSync('pnpm', ['audit', '--json'], { encoding: 'utf8', env, maxBuffer: 1 << 28 });
	let report: Partial<Report>;

	try {
		// SAFETY: pnpm audit --json prints its report, or an error object with no advisories.
		report = JSON.parse(stdout) as Partial<Report>;
	} catch {
		report = {};
	}

	if (report.advisories === undefined) return { lines: [`pnpm audit gave no report: ${stdout}${stderr}`], ok: false };

	const lines = bundled({ advisories: report.advisories }, BUNDLED);

	return { lines, ok: lines.length === 0 };
}
