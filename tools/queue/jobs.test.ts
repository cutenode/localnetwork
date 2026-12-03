// Which of ci.yml's jobs real pull requests run, from its own filters and scope step: the files each
// changed, as GitHub lists them, and the outputs that start the jobs they can fail. The rows are
// samples, at least one for each output: they don't hold every entry of every filter.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import picomatch from 'picomatch';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

/** A filter's entries: globs, other filters' lists, and globs of files changed in certain ways. */
type Entry = string | Record<string, string> | Entry[];

type Step = { id?: string; run?: string; with?: { filters?: string } };

type Call = { with?: Record<string, string> };

const text = readFileSync('.github/workflows/ci.yml', 'utf8');

// SAFETY: ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
const ci = parse(text) as {
	jobs: Record<string, Call> & { changes: { outputs: Record<string, string>; steps: Step[] } };
};

const step = (id: string) => ci.jobs.changes.steps.find((each) => each.id === id);

// SAFETY: the filter step's `filters` is a YAML map of filter names to lists of entries.
const filters = parse(step('filter')?.with?.filters ?? '') as Record<string, Entry[]>;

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

/** Whether an entry of `globs` takes a file of `files`, as dorny/paths-filter's some-with-excludes does. */
function takes(entries: Entry[], files: [string, string][]): boolean {
	const flat = entries.flat(3);
	const globs = flat.flatMap((entry) => (entry instanceof Object ? [] : [entry]));

	const isIn = picomatch(
		globs.filter((glob) => !glob.startsWith('!')),
		{ dot: true }
	);

	const isOut = picomatch(
		globs.flatMap((glob) => (glob.startsWith('!') ? [glob.slice(1)] : [])),
		{ dot: true }
	);

	// `entries.flat(3)` leaves no lists.
	const changedSo = flat.flatMap((entry) =>
		entry instanceof Object && !Array.isArray(entry) ? Object.entries(entry) : []
	);

	const isChangedSo = (status: string, file: string) =>
		changedSo.some(([statuses, glob]) => statuses.split('|').includes(status) && picomatch(glob, { dot: true })(file));

	return files.some(([status, file]) => (isIn(file) || isChangedSo(status, file)) && !isOut(file));
}

const modified = (...files: string[]): [string, string][] => files.map((file) => ['modified', file]);

const added = (...files: string[]): [string, string][] => files.map((file) => ['added', file]);

const POLICY = 'repo_checks_policy';

const RUST = ['locallibrary_linux', 'locallibrary_budgets', 'locallibrary_windows'];

const WEB_CODE = ['web_verify', 'web_integration', 'web_e2e', 'web_lighthouse', 'web_docker'];

// A name misspelled on the way from the scope step to a call reads as empty, and its job never runs.
describe("the changes job's outputs", () => {
	it("each carry the scope output of their name, or say they are another step's", () => {
		const others = Object.entries(ci.jobs.changes.outputs).filter(
			([name, value]) => value !== `\${{ steps.scope.outputs.${name} }}`
		);

		expect(others).toEqual([['group_base', '${{ steps.main.outputs.sha }}']]);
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
			([name, value]) => !name.endsWith('_group_base') && value !== `\${{ needs.changes.outputs.${name} == 'true' }}`
		);

		expect(wrong).toEqual([]);
	});
});

describe.skipIf(bash < 4)('what a pull request runs', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'jobs-'));
	});
	afterEach(() => {
		rmSync(dir, { recursive: true });
	});

	const runs = (files: [string, string][], event = 'pull_request') => {
		const output = join(dir, 'output');
		const matched = Object.entries(filters).map(([name, entries]) => [name, String(takes(entries, files))]);

		execFileSync('bash', ['-eo', 'pipefail', '-c', script], {
			env: {
				...process.env,
				GITHUB_OUTPUT: output,
				EVENT: event,
				CHANGED_FILES: String(files.length),
				FILTER: JSON.stringify(Object.fromEntries(matched)),
				DRAFT: '',
				ALL_OS: '',
				BASE: 'main',
				LAST_PASSED: '',
				WINDOWS_TESTED: ''
			}
		});

		const on = readFileSync(output, 'utf8')
			.split('\n')
			.flatMap((line) => (line.endsWith('=true') ? [line.slice(0, -'=true'.length)] : []));

		// A call none of whose jobs are on takes no runner, and one with a job on has to start.
		const started = CALLS.filter((call) => on.some((name) => name.startsWith(`${call}_`)));
		expect(on.filter((name) => CALLS.includes(name)).toSorted()).toEqual(started.toSorted());

		return on.filter((name) => ![...ALWAYS, ...CALLS].includes(name)).toSorted();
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
			[...RUST, 'locallibrary_release', 'mix_report', 'web_verify', POLICY]
		],
		[
			'#745, a guide the Rust tests read',
			modified('apps/locallibrary/GLOSSARY.md', 'apps/locallibrary/docs/plugins.md'),
			['locallibrary_linux', 'locallibrary_windows', 'web_verify']
		],
		[
			"#600, the plugins' manifests, compiled into the release",
			modified('crates/loclib-plugin/README.md', 'plugins/accounts/google-account/locallibrary-plugin.toml'),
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
			[...RUST, ...WEB_CODE, 'repo_checks_lexicons', POLICY]
		],
		['line endings', modified('.gitattributes'), [...RUST, POLICY]],
		[
			'the fuzzed plugin',
			modified('plugins/interop/src/lib.rs'),
			[...RUST, 'locallibrary_fuzz', 'locallibrary_release', 'mix_report', POLICY]
		],
		['the install guide', modified('apps/locallibrary/docs/install.md'), ['web_verify', 'web_e2e', 'web_docker']],
		["a guide's text", modified('apps/locallibrary/docs/drives.md'), ['web_verify']],
		[
			'a new guide',
			added('apps/locallibrary/docs/new.md'),
			['web_verify', 'web_e2e', 'web_lighthouse', 'web_docker', POLICY]
		],
		[
			"an extension's new guide",
			added('apps/localtoolbox/docs/new.md'),
			['localtoolbox', ...WEB_PAGES, 'web_verify', POLICY]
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
			[...WEB_CODE, 'atstore', 'dependency_review', 'localtoolbox', 'npm_advisories', POLICY]
		],
		['the store pictures', modified('packages/atstore/src/render.ts'), ['atstore', POLICY]],
		["Bombadil's specs", modified('apps/locallibrary/bombadil/lib.mjs'), ['atstore', 'repo_checks_bombadil', POLICY]],
		['a workflow', modified('.github/workflows/labels.yml'), ['dependency_review', 'workflow_lint', POLICY]],
		["what Vite's config imports", modified('apps/web/src/lib/testing/viewports.ts'), [...WEB_CODE, POLICY]],
		[
			"the rest of the stories' helpers",
			modified('apps/web/src/lib/testing/flags.ts'),
			[...WEB_CODE.filter((name) => name !== 'web_lighthouse'), POLICY]
		],
		["the extension's README", modified('apps/localtoolbox/README.md'), ['localtoolbox', POLICY]],
		["the website's messages", modified('apps/web/messages/en.json'), [...WEB_CODE, POLICY]],
		["what Vite's config loads from Storybook", modified('apps/web/.storybook/stub-players.ts'), [...WEB_CODE, POLICY]],
		["the TUI stories' pinned browser", modified('apps/web/.storybook/tui-browser.ts'), [...WEB_CODE, POLICY]],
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
				'locallibrary_release',
				'repo_checks_bombadil',
				POLICY
			]
		]
	])('runs what it can fail for a change to %s', (_, files, jobs) => {
		expect(runs(files)).toEqual(jobs.toSorted());
	});

	// A pull request's own filters pick its jobs, so one that narrowed a filter could skip what it broke.
	it('runs everything on Linux for a change to ci.yml, even when its filters match nothing else', () => {
		const on = runs(modified('.github/workflows/ci.yml'));
		const linux = DECIDED.filter((name) => !/_(cache|windows|macos)$/.test(name));

		expect(on).toEqual(linux.filter((name) => !ALWAYS.includes(name)).toSorted());
	});

	it.each([
		['the Rust caches and the sizes to compare with', modified('Cargo.lock'), ['locallibrary_cache', 'mix_report']],
		["the website's", modified('apps/web/src/lib/x.ts'), ['web_docker', 'web_integration', 'web_verify']],
		["the extension's", modified('apps/localtoolbox/src/background.ts'), ['localtoolbox']],
		['nothing for a guide', modified('apps/locallibrary/docs/drives.md'), []]
	])('keeps %s on a push', (_, files, jobs) => {
		expect(runs(files, 'push')).toEqual(jobs);
	});

	it('measures a group whose budget tools changed, and nothing of the rest of the workspace', () => {
		expect(runs(modified('tools/budgets/measure-archive.sh'), 'merge_group')).toEqual([
			'locallibrary_budgets',
			'locallibrary_release',
			POLICY
		]);
	});
});
