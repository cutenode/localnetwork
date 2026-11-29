// The root's verify scripts: each one's steps, from steps.json, and the ci.yml paths filters that call
// for each, as ci.yml's changes job picks CI's jobs. changed.ts picks scripts by them, and inputs.ts
// keys a step's pass on the files they select.
import { readFileSync } from 'node:fs';
import { filterPaths } from '../budgets/baseline.ts';

/** Each script's steps, from steps.json. */
export const steps = new Map(
	// SAFETY: steps.json maps each script to its commands, and tools/policy/apps.rego reads it as that.
	Object.entries(JSON.parse(readFileSync(new URL('steps.json', import.meta.url), 'utf8')) as Record<string, string[]>)
);

/** ci.yml's text job (typos and lychee, which verify:repo runs) has no filter: it runs on every change. */
export const EVERY_CHANGE = 'every change';

// The root verify's own steps, which the repo checks' policy and knip jobs run too. Each app's filter
// stands in for its `pnpm -r`.
const ROOT_STEPS = [...steps]
	.flatMap(([script, commands]) => (script === 'verify' ? commands : []))
	.filter((command) => !command.startsWith('pnpm -r '));

/** Each script, with the filters that pick it. */
export type Scripts = Record<string, string[]>;

export const SCRIPTS = {
	'pnpm -C apps/web verify': ['web'],
	'pnpm -C apps/localtoolbox verify': ['localtoolbox'],
	'pnpm -C packages/atstore verify': ['atstore'],
	...Object.fromEntries(ROOT_STEPS.map((command) => [command, ['repo_checks']])),
	// The workspace, the crates' READMEs (their doctests), the docs its tests read, and what dist plans from.
	'pnpm verify:rust': ['locallibrary', 'locallibrary_readmes', 'locallibrary_md', 'locallibrary_dist'],
	// Every change, which takes in repo_checks' files and repo_checks_md's.
	'pnpm verify:repo': [EVERY_CHANGE]
} satisfies Scripts;

/** The globs `filter` selects files by. */
export const paths = (filter: string): string[] => (filter === EVERY_CHANGE ? ['**'] : filterPaths(filter));
