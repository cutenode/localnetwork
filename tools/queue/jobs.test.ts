// Which of ci.yml's jobs real pull requests run, from its own filters and scope step: the files each
// changed, as GitHub lists them, and the outputs that start the jobs they can fail. The rows are
// samples, at least one for each output: they don't hold every entry of every filter.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix } from 'node:path';
import { data, Evaluator, Lexer, Parser } from '@actions/expressions';
import { truthy } from '@actions/expressions/result';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { type Entry, ciFilters, selecting } from '../ci-filters.ts';
import { WEB, checkout, loaded, pageFiles, reaching, resolver } from '../imports/imports.ts';
import { type Step as RunStep, load, runSteps } from '../policy/run-steps.ts';
import { reads } from '../reads/reads.ts';
import { unchanged } from './codeql.ts';
import { LEAVES } from './passes.ts';
import type { Narrowed } from './wiring.ts';

type Step = { id?: string; if?: string; run?: string; with?: { filters?: string }; env?: Record<string, string> };

type Call = { with?: Record<string, string> };

const text = readFileSync('.github/workflows/ci.yml', 'utf8');

// SAFETY: ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
const ci = parse(text) as {
	jobs: Record<string, Call> & { changes: { outputs: Record<string, string>; steps: Step[] } };
};

const step = (id: string) => ci.jobs.changes.steps.find((each) => each.id === id);

const filters = ciFilters();

const script = step('scope')?.run ?? '';

// The step's associative arrays need bash 4, and macOS's own is 3.2.
const bash = Number(execFileSync('bash', ['-c', 'echo "${BASH_VERSINFO[0]}"'], { encoding: 'utf8' }));

// On for every pull request, or a call's own switch, which its jobs' outputs turn on.
const ALWAYS = ['repo_checks_text', 'repo_checks_commits', 'repo_checks_diagrams', 'codeql'];

const CALLS = ['locallibrary', 'web', 'repo_checks'];

/** The jobs the scope step decides on, by the outputs of the changes job that carry them. */
const DECIDED = Object.entries(ci.jobs.changes.outputs)
	.flatMap(([name, value]) => (value.startsWith('${{ steps.scope.outputs.') ? [name] : []))
	.filter((name) => ![...CALLS, 'codeql', 'codeql_unchanged', 'codeql_base', 'draft'].includes(name));

const WEB_PAGES = ['web_e2e', 'web_lighthouse', 'web_docker'];

/** Whether `entries` take a file of `files`, each with how it changed. */
function takes(entries: Entry[], files: [string, string][]): boolean {
	const selects = selecting(entries);

	return files.some(([status, file]) => selects(file, status));
}

const modified = (...files: string[]): [string, string][] => files.map((file) => ['modified', file]);

const added = (...files: string[]): [string, string][] => files.map((file) => ['added', file]);

const POLICY = 'repo_checks_policy';

// Not Windows, which waits for the merge queue (LOC-1327), or the release budgets, which leave out
// the tests and run for the Rust that ships (LOC-1407).
const RUST = ['locallibrary_linux', 'locallibrary_budgets'];

const WEB_CODE = ['web_verify', 'web_integration', 'web_e2e', 'web_lighthouse', 'web_docker'];

// The mix report's check (mix-report.yml) runs vitest's server project on src/lib/mix: vitest loads
// vite.config.ts and the project's globalSetup, then the test files, each with what it imports.
const tree = checkout();

const MIX_ENTRIES = [
	...readdirSync(`${WEB}/src/lib/mix`, { recursive: true, encoding: 'utf8' })
		.filter((file) => /\.[cm]?[jt]s$/.test(file))
		.map((file) => `${WEB}/src/lib/mix/${file}`),
	`${WEB}/vite.config.ts`,
	`${WEB}/src/lib/server/testing/pglite.setup.ts`
];

// What the e2e tests, Lighthouse and Docker run (the reach step): walked once.
const PAGES = pageFiles(tree);

describe("the mix report's filter", () => {
	it('starts the job for every file its check loads', () => {
		const files = loaded(tree, MIX_ENTRIES);
		const missing = files.filter((file) => !takes(filters.mix_report ?? [], modified(file)));

		expect(files).toContain(`${WEB}/src/lib/mix/report.ts`);
		expect(missing).toEqual([]);
	});

	it('walks a file the app generates back to the script that writes it', () => {
		expect(resolver(tree)(`${WEB}/src/lib/types.ts`, '#lib/flags/keys.generated.ts')).toEqual([
			`${WEB}/scripts/flag-keys.ts`
		]);
	});

	it("names the server project's globalSetup it walks from", () => {
		expect(readFileSync(`${WEB}/vite.config.ts`, 'utf8')).toContain("'./src/lib/server/testing/pglite.setup.ts'");
	});
});

/** A composite action, as the walk below reads it. */
type Action = { runs: { steps?: { uses?: string; run?: string; with?: Record<string, string> }[] } };

// A path a step names from the repository's root, with the workspace's prefix taken off.
const WORKSPACE = /\$\{?GITHUB_WORKSPACE\}?\/|\$\{\{\s*github\.workspace\s*\}\}\//g;

/** The files `steps` run from the repository: what their scripts and inputs name, and the local actions they use, with theirs. */
function stepFiles(steps: Action['runs']['steps'] = []): string[] {
	return steps.flatMap((each) => {
		const words =
			JSON.stringify([each.run, each.with])
				.replace(WORKSPACE, '')
				.match(/[\w.@/-]+/g) ?? [];

		const named = words.filter((word) => tree.files.has(word));
		const action = each.uses?.startsWith('./') ? `${each.uses.slice(2)}/action.yml` : undefined;

		if (action === undefined) return named;

		// SAFETY: a local action of the repository's, whose shape tools/policy/workflows.rego checks.
		const { runs } = parse(readFileSync(action, 'utf8')) as Action;

		return [...named, action, ...stepFiles(runs.steps)];
	});
}

// The website's e2e, Lighthouse and Docker jobs run what the pages load (the reach step's walk), and
// the local actions their steps use, with the tools those run. Each of those files outside the app
// starts each job: `pnpm happyview:pull` and the pull-image action pull with tools/docker. The
// guides' and flags' text is the docs job's and the flags step's, so for those it's which there are.
describe("the website's page jobs' filters", () => {
	// SAFETY: web-ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
	const { jobs } = parse(readFileSync('.github/workflows/web-ci.yml', 'utf8')) as {
		jobs: Record<string, { steps?: Action['runs']['steps'] }>;
	};

	it.each(WEB_PAGES)('start %s for every file outside the app its job runs', (name) => {
		const run = loaded(tree, stepFiles(jobs[name.slice('web_'.length)]?.steps));
		const files = [...new Set([...PAGES, ...run])].filter((file) => !file.startsWith(`${WEB}/`));
		const status = (file: string) => (/\.md$|^flags\/catalog\//.test(file) ? 'added' : 'modified');

		expect(run).toContain('.github/actions/web-install/action.yml');
		expect(files.filter((file) => !takes(filters[name] ?? [], [[status(file), file]]))).toEqual([]);
	});
});

// For a change to only ci.yml's web_docs paths, web-ci.yml's docs job runs the tests of the files it names and of
// everything that imports one (`vitest related`). So the filter has every doc the web app reads and nothing it doesn't,
// and the job names every file that reads one, as tools/reads/reads.ts finds them outside apps/web.
describe("web's docs filter", () => {
	const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).trim().split('\n');

	const webReads = reads(tracked, (file) => readFileSync(file, 'utf8')).filter(
		({ from, path }) => from.startsWith(`${WEB}/`) && !path.startsWith(`${WEB}/`)
	);

	const isWebDoc = (path: string) => takes(filters.web_docs ?? [], modified(path));

	// Markdown, and what .github holds but the workflows and the actions they use.
	const isDoc = (path: string) => takes(['**/*.md', '.github/**', '!.github/{workflows,actions}/**'], modified(path));

	it('names every doc the web app reads, and only those', () => {
		const read = new Set(webReads.map(({ path }) => path));

		expect(webReads.filter(({ path }) => isDoc(path) && !isWebDoc(path))).toEqual([]);
		expect(tracked.filter((file) => isWebDoc(file) && !read.has(file))).toEqual([]);
	});

	it('starts the docs job from every file that reads one', () => {
		const readers = new Set(webReads.flatMap(({ from, path }) => (isWebDoc(path) ? [posix.relative(WEB, from)] : [])));

		// SAFETY: web-ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
		const webCi = parse(readFileSync('.github/workflows/web-ci.yml', 'utf8')) as {
			jobs: { docs: { steps: { run?: string }[] } };
		};

		const related = webCi.jobs.docs.steps.find(({ run }) => run?.includes('vitest related'))?.run ?? '';

		// The words the shell hands pnpm, from the job's own folder, so quoting and globs count as they do in CI.
		const words = execFileSync('bash', ['--noprofile', '--norc', '-c', `pnpm() { printf '%s\\n' "$@"; }\n${related}`], {
			cwd: WEB,
			encoding: 'utf8'
		});

		const started = words.split('\n').filter((arg) => /^src\/.+\.(?:[cm]?[jt]s|svelte)$/.test(arg));

		expect(started).toEqual([...readers].toSorted());
	});
});

// A name misspelled on the way from the scope step to a call reads as empty, and its job never runs.
describe("the changes job's outputs", () => {
	it("each carry the scope output of their name, or say they are another step's", () => {
		const others = Object.entries(ci.jobs.changes.outputs).filter(
			([name, value]) => value !== `\${{ steps.scope.outputs.${name} }}`
		);

		expect(others).toEqual([
			['group_base', '${{ steps.main.outputs.sha }}'],
			['passes', '${{ steps.keys.outputs.passes }}']
		]);
	});

	it('are the ones the rest of ci.yml reads', () => {
		const read = [...text.matchAll(/needs\.changes\.outputs\.(\w+)/g)].map(([, name]) => name);

		expect(Object.keys(ci.jobs.changes.outputs)).toEqual(expect.arrayContaining(read));
		expect(read).toEqual(expect.arrayContaining(DECIDED));
	});

	it('go to the input they are named for', () => {
		const inputs = ['locallibrary', 'web', 'repo-checks'].flatMap((call) =>
			Object.entries(ci.jobs[call].with ?? {}).map(([input, value]) => [`${call}_${input}`.replaceAll('-', '_'), value])
		);

		const wrong = inputs.filter(
			([name, value]) =>
				!name.endsWith('_group_base') &&
				!name.endsWith('_passes') &&
				value !== `\${{ needs.changes.outputs.${name} == 'true' }}`
		);

		expect(wrong).toEqual([]);
	});
});

// A stacked pull request's CodeQL reuse diffs against its merge base with main (LOC-1465), through the
// filter step's own filters, so the two can't drift apart.
describe("a stacked pull request's filter", () => {
	it("is the filter step's, run only for a pull request whose base isn't main", () => {
		expect(step('stack_filter')?.with).toEqual({
			base: '${{ steps.main_base.outputs.sha }}',
			token: '',
			'predicate-quantifier': 'some-with-excludes',
			filters: step('filter')?.with?.filters
		});
		expect(text).toContain("github.event_name == 'pull_request' && github.base_ref != 'main'");
	});
});

// What real pull requests analysed afresh with an analysis of the same code on main to reuse (LOC-1465).
describe.skipIf(bash < 4)('the CodeQL analyses a pull request reuses', () => {
	/** The CodeQL languages a pull request into `base` reuses an analysis of, when `stacked` changed since its merge base with main. */
	const reused = (files: [string, string][], base = 'main', stacked = files) => {
		const stack = { BASE: base, MAIN_BASE: 'merge-base', STACK_FILTER: JSON.stringify(matching(stacked)) };

		return scope(files, 'pull_request', {}, base === 'main' ? { BASE: base } : stack).codeql_unchanged;
	};

	it.each([
		// #966 and #967 analysed the workflows afresh with none of them changed (F3).
		[
			'#966, a tool and its fixtures',
			modified('tools/linear/fixtures/event.json', 'tools/linear/working-with-bnb.md'),
			'main',
			['actions', 'javascript-typescript', 'rust']
		],
		['a workflow', modified('.github/workflows/labels.yml'), 'main', ['javascript-typescript', 'rust']],
		// #893, a web stack, analysed Rust for 910 s with no Rust in it (F12).
		[
			'#893, a stacked web component',
			modified('apps/web/src/lib/components/ProfileTabs.svelte'),
			'bnb/loc-287-djs-press-kits',
			['actions', 'rust']
		]
	])('reuses an analysis for each language %s leaves alone', (_, files, base, languages) => {
		expect(JSON.parse(reused(files, base) ?? '')).toEqual(languages);
	});

	it('analyses Rust on a stacked web pull request whose layer below changed a crate', () => {
		const below = modified('crates/loclib-audio/src/lib.rs', 'apps/web/src/lib/components/ProfileTabs.svelte');
		expect(
			JSON.parse(reused(modified('apps/web/src/lib/components/ProfileTabs.svelte'), 'bnb/below', below) ?? '')
		).toEqual(['actions']);
	});

	// codeql.yml's dispatch for a pull request's head decides with tools/queue/codeql.ts (LOC-1847).
	it.each([
		['a tool', modified('tools/linear/fixtures/event.json')],
		['a workflow', modified('.github/workflows/labels.yml')],
		['a web component', modified('apps/web/src/lib/components/ProfileTabs.svelte')],
		['a crate and a workflow', modified('crates/loclib-audio/src/lib.rs', '.github/workflows/labels.yml')],
		['the CodeQL config', modified('.github/codeql/codeql-config.yml')]
	])('reuses one for the same languages as a dispatch for its head when it changes %s', (_, files) => {
		expect(JSON.parse(reused(files) ?? '')).toEqual(unchanged(files.map(([, file]) => file)));
	});
});

/** Each filter's outcome for `files`, as the filter step's outputs give them. */
const matching = (files: [string, string][]) =>
	Object.fromEntries(Object.entries(filters).map(([name, entries]) => [name, String(takes(entries, files))]));

/** A step's outputs and outcome, as the steps context holds them. */
type StepResult = { outputs: Record<string, string>; outcome: string };

/** The scope step's outputs for `files` changed on `event`, with `steps` the steps context before it and `env` the step's other inputs. */
function scope(
	files: [string, string][],
	event: string,
	steps: Record<string, StepResult> = {},
	env: Record<string, string> = {}
): Record<string, string> {
	const dir = mkdtempSync(join(tmpdir(), 'jobs-'));
	const output = join(dir, 'output');

	try {
		execFileSync('bash', ['-eo', 'pipefail', '-c', script], {
			env: {
				...process.env,
				GITHUB_OUTPUT: output,
				EVENT: event,
				CHANGED_FILES: String(files.length),
				FILTER: JSON.stringify(matching(files)),
				FLAG_FIELDS: steps.flags?.outputs.fields ?? '',
				DRAFT: '',
				ALL_OS: '',
				QUEUE_CHECKS: '',
				WEB_REACHED: String(
					reaching(
						tree,
						PAGES,
						files.map(([, file]) => file)
					).length > 0
				),
				BASE: 'main',
				LAST_PASSED: '',
				WINDOWS_TESTED: '',
				// What the group_hegel and wiring steps found, as the step's env reads it.
				...Object.fromEntries(
					['HEGEL_PASSED', 'WIRED_LOCALLIBRARY', 'WIRED_WEB'].map((name) => [
						name,
						evaluated(step('scope')?.env?.[name] ?? "''", { steps }).coerceString()
					])
				),
				STEPS: JSON.stringify(steps),
				...env
			}
		});

		const lines = readFileSync(output, 'utf8')
			.split('\n')
			.filter((line) => line.includes('='));

		return Object.fromEntries(
			lines.map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])
		);
	} finally {
		rmSync(dir, { recursive: true });
	}
}

// The jobs with a switch of their own beside the switches they run on, so a pass can turn them off
// (passes.ts), and the switches they run on, and the ones that only pick lint's steps.
const OWN = {
	locallibrary_lint: ['locallibrary_linux', 'locallibrary_docs', 'locallibrary_dist', 'locallibrary_crates'],
	locallibrary_clippy_windows: ['locallibrary_linux', 'locallibrary_docs'],
	locallibrary_msrv: ['locallibrary_linux', 'locallibrary_docs'],
	locallibrary_hegel: ['locallibrary_linux'],
	locallibrary_tests: ['locallibrary_linux', 'locallibrary_coverage'],
	repo_checks_knip: [POLICY]
} satisfies Record<string, string[]>;

// The filters that turn on a job of OWN in a merge queue group whatever its switches do: Hegel's
// coverage runs on the commit that lands when the group changes the workspace (LOC-1451).
const IN_GROUP = new Map<string, string[]>([['locallibrary_hegel', ['locallibrary', 'locallibrary_md']]]);

const LINT_STEPS = new Set(['locallibrary_docs', 'locallibrary_dist', 'locallibrary_crates', 'locallibrary_commands']);

describe.skipIf(bash < 4)('what a pull request runs', () => {
	const runs = (files: [string, string][], event = 'pull_request') => {
		const on = Object.entries(scope(files, event)).flatMap(([name, value]) => (value === 'true' ? [name] : []));

		// A call none of whose jobs are on takes no runner, and one with a job on has to start. The
		// switches that only pick lint's steps start nothing alone.
		const started = CALLS.filter((call) => on.some((name) => name.startsWith(`${call}_`) && !LINT_STEPS.has(name)));
		expect(on.filter((name) => CALLS.includes(name)).toSorted()).toEqual(started.toSorted());

		// With no pass found, a job with a switch of its own runs when one it runs on does, or in a
		// group, when one of its IN_GROUP filters matched.
		const matched = matching(files);

		for (const [own, parents] of Object.entries(OWN)) {
			const grouped = event === 'merge_group' && (IN_GROUP.get(own) ?? []).some((name) => matched[name] === 'true');
			expect(on.includes(own), own).toBe(grouped || parents.some((name) => on.includes(name)));
		}

		return on.filter((name) => ![...ALWAYS, ...CALLS, ...Object.keys(OWN)].includes(name)).toSorted();
	};

	it.each([
		['#748, a TUI story helper', modified('apps/web/src/lib/tui/play.ts'), ['web_verify', 'web_integration', POLICY]],
		['#740, an extension test', modified('apps/localtoolbox/test/tools/artists.test.ts'), ['localtoolbox', POLICY]],
		['#730, a decision record', added('apps/locallibrary/docs/adr/0007-the-collection.md'), [POLICY]],
		[
			'#752, one budget',
			modified('benchmarks/budgets/cli.json'),
			['locallibrary_budgets', 'locallibrary_release', POLICY]
		],
		[
			'#750, how the release is measured',
			modified('benchmarks/README.md', 'tools/budgets/measure-release.sh'),
			['locallibrary_budgets', 'locallibrary_release', POLICY]
		],
		[
			'#751, how it is measured and a Rust test',
			modified(
				'apps/locallibrary/src/tui/frames/tests.rs',
				'tools/budgets/cachegrind.sh',
				'tools/budgets/cachegrind.test.ts'
			),
			[...RUST, 'locallibrary_release', POLICY]
		],
		[
			'#633, the player and its guide',
			[
				...added('apps/locallibrary/changes/loc-262-end-warning-wash.md'),
				...modified('apps/locallibrary/docs/player.md', 'apps/locallibrary/src/tui/ui.rs')
			],
			[...RUST, 'locallibrary_release', 'mix_report', 'web_docs', POLICY]
		],
		[
			'#745, a guide the Rust tests read',
			modified('apps/locallibrary/GLOSSARY.md', 'apps/locallibrary/docs/plugins.md'),
			['locallibrary_linux', 'web_docs']
		],
		[
			"#600, the plugins' manifests, compiled into the release",
			modified('crates/loclib-plugin/README.md', 'plugins/accounts/google-account/locallibrary-plugin.json'),
			[...RUST, 'locallibrary_docs', 'locallibrary_fuzz', 'locallibrary_release', 'mix_report', POLICY]
		],
		[
			'#677, the fuzz targets and their aliases',
			modified('.cargo/config.toml', 'fuzz/Cargo.lock', 'fuzz/Cargo.toml'),
			[
				...RUST,
				'dependency_review',
				'locallibrary_crates',
				'locallibrary_deny',
				'locallibrary_dist',
				'locallibrary_fuzz',
				'locallibrary_release',
				'mix_report',
				POLICY
			]
		],
		// The HappyView the website is deployed with, which the policy tests hold to locallibrary's
		// (LOC-1463): no Rust job.
		[
			"#983, the Railway project and HappyView's deploy",
			[
				...modified(
					'.railway/railway.ts',
					'apps/web/README.md',
					'apps/web/happyview/src/lib/env.ts',
					'apps/web/scripts/happyview-deploy.ts',
					'apps/web/scripts/lib/happyview-deploy.ts'
				),
				...added('tools/policy/railway.test.ts')
			],
			[...WEB_CODE, POLICY]
		]
	])('runs what it can fail for %s', (_, files, jobs) => {
		expect(runs(files)).toEqual(jobs.toSorted());
	});

	it.each([
		['the coverage floors', modified('tools/coverage/floors.json'), ['locallibrary_coverage', POLICY]],
		["the tools' own tests", modified('tools/budgets/budgets.test.ts', 'tools/coverage/coverage.test.ts'), [POLICY]],
		["another tool's code", modified('tools/queue/windows.ts'), [POLICY]],
		[
			'what a reused measurement is keyed on',
			modified('tools/budgets/key.ts', 'tools/budgets/runner.sh'),
			['locallibrary_budgets', 'locallibrary_release', 'web_verify', POLICY]
		],
		[
			'the permission set the mock PDS reads',
			modified('lexicons/computer/localnetwork/locallibraryPublishing.json'),
			[...RUST, ...WEB_CODE, 'repo_checks_lexicons', 'web_fuzz', POLICY]
		],
		['line endings', modified('.gitattributes'), [...RUST, POLICY]],
		[
			'the fuzzed plugin',
			modified('plugins/interop/src/lib.rs'),
			[...RUST, 'locallibrary_fuzz', 'locallibrary_release', 'mix_report', POLICY]
		],
		// #995, which the docs job checks alone (LOC-1464).
		['the install guide', modified('apps/locallibrary/docs/install.md'), ['web_docs']],
		["a guide's text", modified('apps/locallibrary/docs/drives.md'), ['web_docs']],
		['#964, the README', modified('apps/locallibrary/README.md'), ['web_docs', POLICY]],
		[
			'#948, CONTRIBUTING, the labels and the pull request template',
			modified(
				'.github/CONTRIBUTING.md',
				'.github/labels.yml',
				'.github/pull_request_template.md',
				'.github/labeler.yml',
				'PERSONAS.md'
			),
			['web_docs', POLICY]
		],
		[
			'a guide and the page that shows it',
			modified('apps/locallibrary/docs/drives.md', 'apps/web/src/lib/tools/docs.ts'),
			[...WEB_CODE, POLICY]
		],
		[
			'a new guide',
			added('apps/locallibrary/docs/new.md'),
			['web_docs', 'web_e2e', 'web_lighthouse', 'web_docker', POLICY]
		],
		[
			"an extension's new guide",
			added('apps/localtoolbox/docs/new.md'),
			['localtoolbox', ...WEB_PAGES, 'web_docs', POLICY]
		],
		[
			'a library crate',
			modified('crates/loclib-audio/src/mp4.rs'),
			[...RUST, 'locallibrary_fuzz', 'locallibrary_release', 'locallibrary_semver', 'mix_report', POLICY]
		],
		[
			'the commands each build has',
			modified('apps/locallibrary/src/main.rs'),
			[...RUST, 'locallibrary_commands', 'locallibrary_release', 'mix_report', POLICY]
		],
		[
			'the pages a fuzz target starts from',
			modified('vendor/rekordbox-pdb/tests/data/one-song-export.pdb'),
			[...RUST, 'locallibrary_fuzz', 'mix_report', POLICY]
		],
		[
			'the npm lockfile',
			modified('pnpm-lock.yaml'),
			[...WEB_CODE, 'atstore', 'dependency_review', 'localtoolbox', 'npm_advisories', 'web_fuzz', POLICY]
		],
		['the store pictures', modified('packages/atstore/src/render.ts'), ['atstore', POLICY]],
		["Bombadil's specs", modified('apps/locallibrary/bombadil/lib.mjs'), ['atstore', 'repo_checks_bombadil', POLICY]],
		['a workflow', modified('.github/workflows/labels.yml'), ['dependency_review', 'workflow_lint', POLICY]],
		[
			"what Vite's config imports",
			modified('apps/web/src/lib/testing/viewports.ts'),
			[...WEB_CODE, 'mix_report', POLICY]
		],
		[
			"the rest of the stories' helpers, which no page loads (LOC-1464)",
			modified('apps/web/src/lib/testing/flags.ts'),
			['web_verify', 'web_integration', POLICY]
		],
		// What the pages run (LOC-1464): a src/lib file counts for e2e, Lighthouse and Docker only when a
		// route, hook, script, e2e or Docker test or config loads it.
		[
			'a component only stories load',
			modified('apps/web/src/lib/tui/Terminal.svelte'),
			['web_verify', 'web_integration', POLICY]
		],
		// #969 and #980 changed the cover before any page used it; the event page has loaded it since #1051.
		[
			'#969, a new component',
			[
				...modified('.github/labeler/web-ui.yml', 'PERSONAS.md', 'knip.jsonc'),
				...added(
					'apps/web/src/lib/cover/Cover.stories.svelte',
					'apps/web/src/lib/cover/Cover.svelte',
					'apps/web/src/lib/cover/__screenshots__/Cover.stories.svelte/EveryStyle-1-storybook.png',
					'apps/web/src/lib/cover/cover-font.svelte.test.ts',
					'apps/web/src/lib/cover/cover.svelte.test.ts',
					'apps/web/src/lib/cover/render.ts'
				)
			],
			[...WEB_CODE, POLICY]
		],
		[
			'#980, the component again',
			[
				...modified(
					'apps/web/src/lib/cover/Cover.stories.svelte',
					'apps/web/src/lib/cover/Cover.svelte',
					'apps/web/src/lib/cover/cover.svelte.test.ts',
					'apps/web/src/lib/cover/render.ts'
				),
				...added('apps/web/src/lib/cover/__screenshots__/Cover.stories.svelte/EveryStyleInGreen-1-storybook.png')
			],
			[...WEB_CODE, POLICY]
		],
		[
			"#981, a stories' helper and a route's stories",
			modified(
				'apps/web/src/lib/testing/WithSiteHeader.svelte',
				'apps/web/src/routes/dashboard/bookings/[skey]/page.stories.svelte',
				'apps/web/src/routes/dashboard/bookings/[skey]/__screenshots__/page.stories.svelte/Confirmed-1-storybook.png'
			),
			['web_verify', 'web_integration', POLICY]
		],
		['a page', modified('apps/web/src/routes/+page.svelte'), [...WEB_CODE, POLICY]],
		[
			'a component a page loads, beside one none does',
			modified('packages/ui/src/SiteHeader.svelte', 'apps/web/src/lib/tui/Terminal.svelte'),
			[...WEB_CODE, POLICY]
		],
		[
			'a data file, which a server module can read without an import',
			modified('apps/web/src/lib/headline.schema.json'),
			[...WEB_CODE, POLICY]
		],
		["the extension's README", modified('apps/localtoolbox/README.md'), ['localtoolbox', 'web_docs', POLICY]],
		['what the mix report reader imports', modified('apps/web/src/lib/dj.ts'), [...WEB_CODE, 'mix_report', POLICY]],
		["the website's messages", modified('apps/web/messages/en.json'), [...WEB_CODE, POLICY]],
		[
			"what Vite's config loads from Storybook",
			modified('apps/web/.storybook/stub-players.ts'),
			[...WEB_CODE, 'mix_report', POLICY]
		],
		[
			"the stories' pinned browser",
			modified('apps/web/.storybook/screens-browser.ts'),
			[...WEB_CODE, 'mix_report', POLICY]
		],
		[
			"the stories' browser image, which only the stories pull",
			modified('apps/web/.storybook/screens-browser.json'),
			['web_verify', 'web_integration', POLICY]
		],
		["the stories' encoded captures", modified('apps/web/.storybook/captures.ts'), [...WEB_CODE, 'mix_report', POLICY]],
		['the rest of Storybook', modified('apps/web/.storybook/preview.ts'), ['web_verify', 'web_integration', POLICY]],
		[
			'the Node version',
			modified('.node-version'),
			[
				...WEB_CODE,
				'atstore',
				'localtoolbox',
				'locallibrary_budgets',
				'locallibrary_coverage',
				'locallibrary_fuzz',
				'repo_checks_bombadil',
				'web_fuzz',
				POLICY
			]
		],
		// Not the release budgets, which measure it in the merge queue only (LOC-1456).
		[
			'how the release budgets install their packages',
			modified('.github/actions/apt-packages/action.yml'),
			[...RUST, 'mix_report', 'workflow_lint', POLICY]
		],
		['how a release signs Windows', modified('tools/dist-repack/settings.ts'), ['locallibrary_signing', POLICY]],
		[
			'the Rust that ships',
			modified('crates/locallibrary/src/lib.rs'),
			[...RUST, 'locallibrary_fuzz', 'locallibrary_release', 'mix_report', POLICY]
		]
	])('runs what it can fail for a change to %s', (_, files, jobs) => {
		expect(runs(files)).toEqual(jobs.toSorted());
	});

	// The crates' READMEs are their crate docs, which clippy lints with -D warnings and every build
	// compiles in.
	it("runs clippy for Windows and msrv for a change to a crate's README alone", () => {
		const on = Object.entries(scope(modified('crates/loclib-audio/README.md'), 'pull_request')).flatMap(
			([name, value]) => (value === 'true' ? [name] : [])
		);

		expect(on).toEqual(expect.arrayContaining(['locallibrary_clippy_windows', 'locallibrary_msrv']));
	});

	// A pull request's own filters pick its jobs, so one that narrowed a filter could skip what it broke.
	it('runs everything on Linux but the release budgets for a change to ci.yml, even when its filters match nothing else', () => {
		const on = runs(modified('.github/workflows/ci.yml'));

		// Every switch, the ones only the jobs with switches of their own run on included, but other
		// OSes, the release budgets (merge queue only), what main's pushes alone run (the caches and
		// HappyView's deploy), the jobs with switches of their own, and the docs tests, which verify runs.
		const linux = [...new Set([...DECIDED, ...Object.values(OWN).flat()])].filter(
			(name) => !/_(cache|windows|macos|release|deploy)$/.test(name) && !(name in OWN) && name !== 'web_docs'
		);

		expect(on).toEqual(linux.filter((name) => !ALWAYS.includes(name)).toSorted());
	});

	it.each([
		['the Rust caches and the sizes to compare with', modified('Cargo.lock'), ['locallibrary_cache']],
		["the website's", modified('apps/web/src/lib/x.ts'), ['web_docker', 'web_integration', 'web_verify']],
		[
			'the HappyView project, which the deploy sends',
			modified('apps/web/happyview/happyview.toml'),
			['web_deploy', 'web_docker', 'web_integration', 'web_verify']
		],
		["the extension's", modified('apps/localtoolbox/src/background.ts'), ['localtoolbox']],
		['nothing for a guide', modified('apps/locallibrary/docs/drives.md'), []]
	])('keeps %s on a push', (_, files, jobs) => {
		expect(runs(files, 'push')).toEqual(jobs);
	});

	it("runs only the docs tests of web's for a group that changed only the docs it reads", () => {
		expect(runs(modified('apps/locallibrary/docs/drives.md'), 'merge_group')).toEqual(['web_docs']);
	});

	it('measures a group whose budget tools changed, and nothing of the rest of the workspace', () => {
		expect(runs(modified('tools/budgets/measure-archive.sh'), 'merge_group')).toEqual([
			'locallibrary_budgets',
			'locallibrary_release',
			POLICY
		]);
	});

	// A dry run of the signing only a release does for real (LOC-1323).
	it('signs a stand-in Windows archive in a group that changed how a release signs it', () => {
		expect(runs(modified('tools/dist-repack/repack.ts'), 'merge_group')).toEqual(['locallibrary_signing', POLICY]);
	});

	// A pull request that only changes how the release budgets are wired up skips them (LOC-1456).
	it("measures a group whose release budgets' packages changed", () => {
		expect(runs(modified('.github/actions/apt-packages/action.yml'), 'merge_group')).toEqual([
			'locallibrary_budgets',
			'locallibrary_macos',
			'locallibrary_release',
			'locallibrary_windows',
			POLICY,
			'workflow_lint'
		]);
	});
});

/** A value in a workflow's contexts, as JSON. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

type Contexts = Record<string, Json>;

/** A job or step as the simulation below reads it. */
type Node = {
	id?: string;
	if?: string;
	needs?: string | string[];
	uses?: string;
	with?: Record<string, string | boolean>;
	steps?: Node[];
	outputs?: Record<string, string>;
};

// SAFETY: the repository's own workflows, whose shape tools/policy/workflows.rego checks.
const workflow = (path: string) => parse(readFileSync(path, 'utf8')) as { jobs: Record<string, Node> };

const { jobs: ciJobs } = workflow('.github/workflows/ci.yml');

// CI passed, whose steps the simulation runs.
const { passed } = load<{ jobs: { passed: { needs: string[]; steps: RunStep[] } } }>('.github/workflows/ci.yml').jobs;

// The status functions. Every job a job needs passed or was skipped here, so only success() and
// always() hold.
const STATUS = new Map(
	['success', 'always', 'cancelled', 'failure'].map((name) => [
		name,
		{ name, minArgs: 0, maxArgs: 0, call: () => new data.BooleanData(name === 'success' || name === 'always') }
	])
);

/** What an expression, bare as an `if:` or in `${{ }}`, comes to with `contexts`, as GitHub evaluates it. */
function evaluated(expression: string, contexts: Contexts) {
	const bare = /^\$\{\{([\s\S]*)\}\}$/.exec(expression.trim())?.[1] ?? expression;
	const ast = new Parser(new Lexer(bare).lex().tokens, Object.keys(contexts), [...STATUS.values()]).parse();
	// SAFETY: the reviver turns each JSON object into a dictionary, the top one included.
	const context = JSON.parse(JSON.stringify(contexts), data.reviver) as data.Dictionary;

	return new Evaluator(ast, context, STATUS).evaluate();
}

const holds = (condition: string | undefined, contexts: Contexts) =>
	condition === undefined || truthy(evaluated(condition, contexts));

/** An input or `with:` value: an expression's result, or the value as it's written. */
function given(value: string | boolean | undefined, contexts: Contexts): Json {
	if (value === undefined || value === true || value === false || !value.startsWith('${{')) return value ?? null;

	// SAFETY: data.replacer writes an expression's result as the JSON it stands for.
	return JSON.parse(JSON.stringify(evaluated(value, contexts), data.replacer)) as Json;
}

// A job with no status function in its `if:` also needs every job it needs to have passed.
const statusFree = (condition = '') => !/\b(success|always|cancelled|failure)\(/.test(condition);

type Event = 'pull_request' | 'merge_group' | 'push';

/**
 * What a run does with `files` changed on `event`, when the leaf jobs in `found` have a pass marker:
 * for a merge queue group, Hegel's, which its pull request's run saved. `wired` is what the wiring
 * step prints (tools/queue/wiring.ts).
 */
function simulate(event: Event, files: [string, string][], found: string[] = [], wired: Record<string, Narrowed> = {}) {
	const github = {
		event_name: event,
		base_ref: event === 'pull_request' ? 'main' : '',
		event: { pull_request: event === 'pull_request' ? { changed_files: files.length, number: 1 } : null }
	};

	const runner = { temp: '/runner/temp' };
	const keys = Object.fromEntries(Object.keys(LEAVES).map((name) => [name, `passed-${name}-key`]));

	const made = new Map([
		['filter', matching(files)],
		['pr', { draft: 'false', all_os: 'false', queue_checks: 'false' }],
		['keys', { passes: JSON.stringify({ image: 'image ubuntu24 1', ...keys }) }],
		['group_hegel', { passed: String(found.includes('locallibrary_hegel')) }],
		['wiring', Object.fromEntries(Object.entries(wired).map(([call, outputs]) => [call, JSON.stringify(outputs)]))]
	]);

	const steps: Record<string, StepResult> = {};
	const lookups: { name: string; key: Json; lookupOnly: Json }[] = [];

	// The changes job's steps up to the scope step, and the scope step itself.
	for (const each of ciJobs.changes?.steps ?? []) {
		const id = each.id ?? '';

		if (id === 'scope') {
			steps[id] = { outputs: scope(files, event, steps), outcome: 'success' };
			break;
		}

		if (!holds(each.if, { github, steps, runner })) {
			if (id !== '') steps[id] = { outputs: {}, outcome: 'skipped' };
			continue;
		}

		const leaf = id.startsWith('passed_') ? id.slice('passed_'.length) : undefined;

		if (leaf !== undefined) {
			const key = given(each.with?.key, { github, steps, runner });

			lookups.push({ name: leaf, key, lookupOnly: each.with?.['lookup-only'] ?? null });
		}

		const outputs = leaf === undefined ? (made.get(id) ?? {}) : { 'cache-hit': String(found.includes(leaf)) };

		if (id !== '') steps[id] = { outputs, outcome: 'success' };
	}

	const outputs = Object.fromEntries(
		Object.entries(ciJobs.changes?.outputs ?? {}).map(([name, value]) => [
			name,
			evaluated(value, { steps }).coerceString()
		])
	);

	const needs = new Map([['changes', { result: 'success' }]]);
	const ran: string[] = [];
	const saved: string[] = [];

	// Each call, and each of its workflow's jobs, as all of them pass when they run. A call none of
	// whose jobs run counts as skipped: GitHub doesn't document what it reports for one, and skipped
	// is what fails CI passed when the changes job said the call has work.
	for (const [call, job] of Object.entries(ciJobs)) {
		if (call === 'changes' || call === 'passed') continue;

		const contexts = { github, needs: { changes: { outputs, result: 'success' } } };

		// A job of ci.yml's own, not a call: it runs as itself.
		if (job.uses === undefined) {
			const runs = holds(job.if, { github, needs: { ...Object.fromEntries(needs), ...contexts.needs } });

			if (runs) ran.push(call);
			needs.set(call, { result: runs ? 'success' : 'skipped' });
			continue;
		}

		const inputs = Object.fromEntries(
			Object.entries(job.with ?? {}).map(([name, value]) => [name, given(value, contexts)])
		);

		const results = new Map<string, { result: string }>();

		for (const [id, inner] of holds(job.if, contexts) ? Object.entries(workflow(job.uses?.slice(2) ?? '').jobs) : []) {
			const needed = [inner.needs ?? []].flat();

			const done = {
				github,
				inputs,
				needs: Object.fromEntries(
					needed.map((name) => [name, { result: results.get(name)?.result ?? 'skipped', outputs: {} }])
				)
			};

			const runs =
				holds(inner.if, done) &&
				(!statusFree(inner.if) || needed.every((name) => results.get(name)?.result === 'success'));

			results.set(id, { result: runs ? 'success' : 'skipped' });

			if (!runs) continue;

			ran.push(`${call}/${id}`);

			for (const each of inner.steps ?? []) {
				if (each.uses === './.github/actions/passed' && holds(each.if, { github, inputs }))
					saved.push(String(each.with?.name));
			}
		}

		needs.set(call, { result: ran.some((name) => name.startsWith(`${call}/`)) ? 'success' : 'skipped' });
	}

	// CI passed's steps, as the runner runs them, given the results of the jobs it needs.
	const needed = Object.fromEntries(passed.needs.map((name) => [name, needs.get(name)]));
	let failed = false;

	try {
		runSteps(
			passed.steps,
			{ PATH: process.env.PATH },
			{
				'toJSON(needs)': JSON.stringify({ ...needed, changes: { outputs, result: 'success' } }),
				'toJSON(needs.changes.outputs)': JSON.stringify(outputs),
				'needs.changes.outputs.draft': outputs.draft,
				'github.event_name': event
			}
		);
	} catch {
		failed = true;
	}

	return { lookups, lookedUp: lookups.map(({ name }) => name).toSorted(), ran, saved: saved.toSorted(), failed };
}

// The jobs that save a pass, by the changes job's output that starts each.
const LEAF_JOBS = {
	workflow_lint: 'workflow-lint/lint',
	mix_report: 'mix-report/fixture',
	repo_checks_bombadil: 'repo-checks/bombadil',
	repo_checks_knip: 'repo-checks/knip',
	locallibrary_lint: 'locallibrary/lint',
	locallibrary_clippy_windows: 'locallibrary/clippy-windows',
	locallibrary_msrv: 'locallibrary/msrv',
	locallibrary_hegel: 'locallibrary/hegel',
	locallibrary_tests: 'locallibrary/coverage'
} satisfies Record<keyof typeof LEAVES, string>;

const LEAF_NAMES = Object.keys(LEAF_JOBS).toSorted();

// Never skipped by a pass: what reads the base, the pull request, the network or the time, the
// jobs that explore new inputs on each run, and what others need (passes.ts).
const NEVER = new Set([
	'locallibrary_linux',
	'locallibrary_budgets',
	'locallibrary_coverage',
	'locallibrary_release',
	'locallibrary_signing',
	'locallibrary_deny',
	'locallibrary_semver',
	'locallibrary_fuzz',
	'locallibrary_windows',
	'locallibrary_macos',
	'web_verify',
	'web_integration',
	'web_e2e',
	'web_lighthouse',
	'web_docker',
	'localtoolbox',
	'atstore',
	'npm_advisories',
	'repo_checks_policy',
	'repo_checks_lexicons',
	'repo_checks_diagrams',
	'repo_checks_text',
	'repo_checks_commits',
	'dependency_review',
	'codeql'
]);

// Rust code, which the mix report, the policies and knip read too, a workflow, and Bombadil's specs:
// every leaf job has work.
const EVERY_LEAF = modified(
	'crates/loclib-audio/src/lib.rs',
	'.github/workflows/labels.yml',
	'apps/locallibrary/bombadil/lib.mjs'
);

describe.skipIf(bash < 4)('a pass an earlier run of the pull request saved', () => {
	it('is looked up for the leaf jobs only, each by its own key', () => {
		const { lookups, lookedUp } = simulate('pull_request', EVERY_LEAF);

		expect(lookedUp).toEqual(LEAF_NAMES);
		// Each its own job's key, without restoring anything.
		expect(lookups).toEqual(lookups.map(({ name }) => ({ name, key: `passed-${name}-key`, lookupOnly: true })));
		expect(lookedUp.filter((name) => NEVER.has(name))).toEqual([]);
		expect(Object.keys(LEAVES).toSorted()).toEqual(LEAF_NAMES);
	});

	it('is saved by the leaf jobs only', () => {
		const savers = readdirSync('.github/workflows').flatMap((file) =>
			Object.entries(workflow(`.github/workflows/${file}`).jobs).flatMap(([id, job]) =>
				(job.steps ?? []).flatMap((each) =>
					each.uses === './.github/actions/passed'
						? [[String(each.with?.name), `${file.replace(/(-ci)?\.yml$/, '')}/${id}`]]
						: []
				)
			)
		);

		expect(Object.fromEntries(savers)).toEqual(LEAF_JOBS);
	});

	it('is missing: each leaf job runs and saves its pass, and CI passed passes', () => {
		const { ran, saved, failed } = simulate('pull_request', EVERY_LEAF);

		expect(ran).toEqual(expect.arrayContaining(Object.values(LEAF_JOBS)));
		expect(saved).toEqual(LEAF_NAMES);
		expect(failed).toBe(false);
	});

	it('is found: each leaf job is skipped, the rest still run, and CI passed passes', () => {
		const { ran, saved, failed } = simulate('pull_request', EVERY_LEAF, LEAF_NAMES);

		expect(ran.filter((name) => Object.values(LEAF_JOBS).includes(name))).toEqual([]);
		expect(ran).toEqual(expect.arrayContaining(['locallibrary/build', 'locallibrary/budgets', 'repo-checks/policy']));
		expect(saved).toEqual([]);
		expect(failed).toBe(false);
	});

	it.each([
		[
			"a crate's README, which only clippy, msrv and lint's crate docs read",
			modified('crates/loclib-audio/README.md'),
			['locallibrary_lint', 'locallibrary_clippy_windows', 'locallibrary_msrv'],
			'locallibrary/'
		],
		['a workflow, the workflow lint', modified('.github/workflows/labels.yml'), ['workflow_lint'], 'workflow-lint/']
	])('is found for %s: the call starts no runner, and CI passed passes', (_, files, found, call) => {
		const without = simulate('pull_request', files);
		const { ran, failed } = simulate('pull_request', files, found);

		expect(without.ran.filter((name) => name.startsWith(call))).not.toEqual([]);
		expect(ran.filter((name) => name.startsWith(call))).toEqual([]);
		expect(failed).toBe(false);
	});

	// #976 was reopened after #977 changed only budget tooling, for its budgets job to judge it against
	// the new allowances, and reran every job (LOC-1460): the keys of the rest didn't change.
	it('is found for the Rust tests and Hegel: the shards, Hegel and coverage skip, and the budgets run', () => {
		const files = modified(
			'crates/loclib-rekordbox-db/README.md',
			'crates/loclib-rekordbox-db/src/scratch.rs',
			'crates/loclib-rekordbox-db/src/scratch/tests.rs'
		);

		const tests = ['locallibrary/test', 'locallibrary/hegel', 'locallibrary/coverage'];

		expect(simulate('pull_request', files).ran).toEqual(expect.arrayContaining(tests));

		const { ran, failed } = simulate('pull_request', files, LEAF_NAMES);

		expect(ran.filter((name) => tests.includes(name))).toEqual([]);
		expect(ran).toEqual(expect.arrayContaining(['locallibrary/build', 'locallibrary/budgets']));
		expect(failed).toBe(false);
	});

	it('runs the shards and coverage alone for a change to the coverage tools, and skips both on a pass', () => {
		const rust = (found: string[] = []) =>
			simulate('pull_request', modified('tools/coverage/patch.json'), found).ran.filter((name) =>
				name.startsWith('locallibrary/')
			);

		expect(rust()).toEqual(['locallibrary/build', 'locallibrary/test', 'locallibrary/coverage']);
		expect(rust(['locallibrary_tests'])).toEqual([]);
	});

	it("doesn't skip lint when it has more than the workspace's checks, which it saves no pass for", () => {
		const { ran, saved } = simulate('pull_request', modified('apps/locallibrary/src/main.rs'), LEAF_NAMES);

		expect(ran).toContain('locallibrary/lint');
		expect(ran).not.toContain('locallibrary/msrv');
		expect(saved).toEqual([]);
	});

	it("doesn't skip anything when the pull request changes ci.yml, whose filters the keys come from", () => {
		const { ran } = simulate(
			'pull_request',
			modified('.github/workflows/ci.yml', ...EVERY_LEAF.map(([, file]) => file)),
			LEAF_NAMES
		);

		expect(ran).toEqual(expect.arrayContaining(Object.values(LEAF_JOBS)));
	});

	it.each<Event>(['merge_group', 'push'])('is neither looked up nor saved on a %s', (event) => {
		const { lookedUp, saved, failed } = simulate(event, EVERY_LEAF, LEAF_NAMES);

		expect(lookedUp).toEqual([]);
		expect(saved).toEqual([]);
		expect(failed).toBe(false);
	});

	it('is neither looked up nor saved on a draft', () => {
		const keys = ciJobs.changes?.steps?.find((each) => each.id === 'keys');

		expect(
			holds(keys?.if, { github: { event_name: 'pull_request' }, steps: { pr: { outputs: { draft: 'true' } } } })
		).toBe(false);
		expect(
			holds(keys?.if, { github: { event_name: 'pull_request' }, steps: { pr: { outputs: { draft: 'false' } } } })
		).toBe(true);
	});
});

// Hegel's floor holds on the commit that lands, so a merge queue group runs it, on the build the
// budgets job makes, unless its pull request's run passed it on the same inputs (LOC-1451).
describe.skipIf(bash < 4)('Hegel coverage in a merge queue group', () => {
	const RUST_CODE = modified('crates/loclib-audio/src/lib.rs');

	it.each([
		['the workspace', RUST_CODE],
		['the Markdown the tests read', modified('apps/locallibrary/docs/player.md')],
		['ci.yml, even with a pass found', modified('.github/workflows/ci.yml'), ['locallibrary_hegel']]
	])('runs for a group that changes %s, and CI passed passes', (_, files, found: string[] = []) => {
		const { ran, failed } = simulate('merge_group', files, found);

		expect(ran).toEqual(expect.arrayContaining(['locallibrary/build', 'locallibrary/hegel']));
		// The shards and the whole suite's coverage stay on pull requests.
		expect(ran).not.toContain('locallibrary/test');
		expect(failed).toBe(false);
	});

	it("is skipped when the group's pull request passed it on the same inputs, and the rest still run", () => {
		const { ran, saved, failed } = simulate('merge_group', RUST_CODE, ['locallibrary_hegel']);

		expect(ran).not.toContain('locallibrary/hegel');
		expect(ran).toEqual(expect.arrayContaining(['locallibrary/build', 'locallibrary/budgets']));
		expect(saved).toEqual([]);
		expect(failed).toBe(false);
	});

	it.each([
		["the website's code", modified('apps/web/src/lib/x.ts')],
		['the budget tools', modified('tools/budgets/measure-archive.sh')]
	])("doesn't run for a group that changes only %s", (_, files) => {
		expect(simulate('merge_group', files).ran).not.toContain('locallibrary/hegel');
	});

	it('runs on a pull request with the Linux jobs, and not on a push to main', () => {
		expect(simulate('pull_request', RUST_CODE).ran).toContain('locallibrary/hegel');
		expect(simulate('push', modified('Cargo.lock')).ran).not.toContain('locallibrary/hegel');
	});
});

// Only main saves caches, so only its pushes replace any (LOC-1499).
describe.skipIf(bash < 4)("pruning main's replaced caches", () => {
	it('runs after a push to main, and never for a pull request or a group', () => {
		expect(simulate('push', modified('Cargo.lock')).ran).toContain('prune-caches');
		expect(simulate('pull_request', modified('Cargo.lock')).ran).not.toContain('prune-caches');
		expect(simulate('merge_group', modified('Cargo.lock')).ran).not.toContain('prune-caches');
	});
});

// A pull request that changes a call's workflow or cargo's config runs the jobs whose definitions
// changed, beside what the rest of its files start (LOC-1462), as the wiring step prints them.
describe.skipIf(bash < 4)("a change to a call's wiring", () => {
	const of = (call: string, ran: string[]) => ran.filter((name) => name.startsWith(`${call}/`));
	const none = { filters: [], jobs: [] };

	it('runs the jobs whose steps changed and what the coverage tools start, for #974', () => {
		const files = modified(
			'.cargo/config.toml',
			'.github/workflows/locallibrary-ci.yml',
			'tools/coverage/coverage.test.ts',
			'tools/coverage/coverage.ts'
		);

		const everything = of('locallibrary', simulate('pull_request', files).ran);

		const { ran, failed } = simulate('pull_request', files, [], {
			locallibrary: { filters: ['locallibrary_coverage'], jobs: ['locallibrary_hegel', 'locallibrary_tests'] }
		});

		expect(everything).toEqual(
			expect.arrayContaining(['locallibrary/fuzz-targets', 'locallibrary/semver', 'locallibrary/msrv'])
		);
		expect(of('locallibrary', ran)).toEqual([
			'locallibrary/build',
			'locallibrary/test',
			'locallibrary/hegel',
			'locallibrary/coverage'
		]);
		expect(failed).toBe(false);
	});

	it('runs none of the call for comments alone, and CI passed passes', () => {
		const files = modified('.github/workflows/locallibrary-ci.yml', '.cargo/config.toml');
		const { ran, failed } = simulate('pull_request', files, [], { locallibrary: none });

		expect(of('locallibrary', ran)).toEqual([]);
		expect(failed).toBe(false);
	});

	it("runs none of web's for a line only main reads, for #984", () => {
		const files = modified('.github/workflows/web-ci.yml', '.github/workflows/locallibrary-cache.yml');

		expect(of('web', simulate('pull_request', files).ran)).not.toEqual([]);
		expect(of('web', simulate('pull_request', files, [], { web: none }).ran)).toEqual([]);
	});

	it('runs what the rest of the files start too', () => {
		const files = modified('.github/workflows/locallibrary-ci.yml', 'crates/loclib-audio/src/lib.rs');

		const { ran } = simulate('pull_request', files, [], {
			locallibrary: {
				filters: ['locallibrary', 'locallibrary_release', 'locallibrary_release_code'],
				jobs: ['locallibrary_semver']
			}
		});

		expect(of('locallibrary', ran)).toEqual(
			expect.arrayContaining(['locallibrary/test', 'locallibrary/release-budgets', 'locallibrary/semver'])
		);
		expect(of('locallibrary', ran)).not.toContain('locallibrary/deny');
	});

	it('runs lint with its workspace checks', () => {
		const files = modified('.github/workflows/locallibrary-ci.yml');

		const { ran } = simulate('pull_request', files, [], {
			locallibrary: { filters: [], jobs: ['locallibrary_lint', 'locallibrary_linux'] }
		});

		expect(of('locallibrary', ran)).toContain('locallibrary/lint');
		expect(of('locallibrary', ran)).not.toContain('locallibrary/test');
	});

	it('still runs every Linux job when ci.yml changed too', () => {
		const files = modified('.github/workflows/ci.yml', '.github/workflows/locallibrary-ci.yml');
		const { ran } = simulate('pull_request', files, [], { locallibrary: none });

		expect(ran).toEqual(
			expect.arrayContaining([
				'locallibrary/lint',
				'locallibrary/test',
				'locallibrary/fuzz-targets',
				'locallibrary/semver'
			])
		);
	});
});

// A flag's description shows only in the staff console, so an edit to it alone doesn't run the
// website's e2e, Lighthouse and Docker jobs (LOC-1461). The flags step compares the rest.
describe.skipIf(bash < 4)('a flag change', () => {
	const FLAG = 'flags/catalog/atmospherePublishing.json';

	/** A flag file as flags/flag.schema.json describes it. */
	type Flag = { $schema: string; key: string; description: string; type: string; removeBy?: string };

	const flag: Flag = {
		$schema: '../flag.schema.json',
		key: 'atmospherePublishing',
		description: 'Publishing to the signed-in account.',
		type: 'release',
		removeBy: '2027-03-01'
	};

	/** The flags step's `fields` for a flag that was `before` on the base and is `after` now. */
	function compared(before: Flag, after: Flag, base?: string): string {
		const dir = mkdtempSync(join(tmpdir(), 'flags-'));

		const git = (...args: string[]) =>
			execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
				cwd: dir,
				encoding: 'utf8'
			}).trim();

		const commit = (value: Flag) => {
			writeFileSync(join(dir, FLAG), `${JSON.stringify(value, null, '\t')}\n`);
			git('add', '.');
			git('commit', '-q', '-m', 'flag');

			return git('rev-parse', 'HEAD');
		};

		try {
			git('init', '-q');
			mkdirSync(join(dir, 'flags/catalog'), { recursive: true });
			const first = commit(before);
			commit(after);
			execFileSync('bash', ['-eo', 'pipefail', '-c', step('flags')?.run ?? ''], {
				cwd: dir,
				env: { ...process.env, BASE: base ?? first, GITHUB_OUTPUT: join(dir, 'output') },
				stdio: 'pipe'
			});

			return readFileSync(join(dir, 'output'), 'utf8').trim();
		} finally {
			rmSync(dir, { recursive: true });
		}
	}

	it.each([
		['its description alone, as #847 did', 'fields=false', { description: 'Something else.' }],
		['its key', 'fields=true', { key: 'atmospherePublishingTwo' }],
		['its type', 'fields=true', { type: 'ops', removeBy: undefined }],
		['its description and removeBy', 'fields=true', { description: 'Something else.', removeBy: '2027-04-01' }]
	])('says %2$s for a flag that changed %1$s', (_, expected, change) => {
		expect(compared(flag, { ...flag, ...change })).toBe(expected);
	});

	it("counts as a change when the base can't be fetched", () => {
		expect(compared(flag, { ...flag, description: 'Something else.' }, '0'.repeat(40))).toBe('fields=true');
	});

	/** The website's jobs that run for `files`, with `fields` the flags step's output when it runs. */
	const pages = (files: [string, string][], fields = 'false') => {
		const runs = holds(step('flags')?.if, { steps: { filter: { outputs: matching(files) } } });
		const on = scope(files, 'pull_request', runs ? { flags: { outputs: { fields }, outcome: 'success' } } : {});

		return ['web_verify', 'web_integration', ...WEB_PAGES].filter((name) => on[name] === 'true');
	};

	it("runs verify and integration, and not the pages' jobs, for #847's description edit", () => {
		expect(pages(modified(FLAG), 'false')).toEqual(['web_verify', 'web_integration']);
	});

	it.each([
		['a modified flag whose other fields changed', modified(FLAG), 'true'],
		['an added flag', added('flags/catalog/newPlanner.json'), 'false'],
		['a deleted flag', [['deleted', FLAG]] satisfies [string, string][], 'false'],
		['the shared decision vectors', modified('flags/vectors.json'), 'false']
	])("runs the pages' jobs too for %s", (_, files, fields) => {
		expect(pages(files, fields)).toEqual(['web_verify', 'web_integration', ...WEB_PAGES]);
	});
});
