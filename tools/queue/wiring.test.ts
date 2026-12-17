import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';
import { CALLS, changedJobs, filterNames, narrowed, run, type Show, show } from './wiring.ts';

const LOCALLIBRARY = '.github/workflows/locallibrary-ci.yml';

const WEB = '.github/workflows/web-ci.yml';

const CONFIG = '.cargo/config.toml';

const read = (file: string) => readFileSync(file, 'utf8');

const FILTERS = filterNames(read('.github/workflows/ci.yml'));

/** `file` with `edit` made to its parsed workflow, written back out. */
function edited(file: string, edit: (doc: ReturnType<typeof parseDocument>) => void): string {
	const doc = parseDocument(read(file));

	edit(doc);

	return doc.toString();
}

/** The outputs `narrowed` gives for `after`, each file's new text, over the files as they are now. */
const narrow = (after: Record<string, string>, also: string[] = []) => {
	const files = [...Object.keys(after), ...also];
	const shown: Show = (commit, file) => (commit === 'head' && file in after ? after[file] : read(file));

	return narrowed(files, FILTERS, 'base', 'head', shown);
};

const STEP = { run: 'echo hi' };

describe('a change to a reusable workflow or to cargo config', () => {
	// #974 added a step to the Hegel and coverage jobs, changed only comments in config.toml, and
	// changed the coverage tools.
	it('runs the jobs whose steps changed, beside what the rest starts, for #974', () => {
		const workflow = edited(LOCALLIBRARY, (doc) => {
			doc.addIn(['jobs', 'hegel', 'steps'], STEP);
			doc.addIn(['jobs', 'coverage', 'steps'], STEP);
		});

		const config = `# A new comment.\n${read(CONFIG)}`;

		expect(narrow({ [LOCALLIBRARY]: workflow, [CONFIG]: config }, ['tools/coverage/coverage.ts'])).toEqual({
			locallibrary: { filters: ['locallibrary_coverage'], jobs: ['locallibrary_hegel', 'locallibrary_tests'] }
		});
	});

	it('runs nothing for comments alone', () => {
		const comments = {
			[LOCALLIBRARY]: `# A new comment.\n${read(LOCALLIBRARY)}`,
			[CONFIG]: `# One more.\n${read(CONFIG)}`
		};

		expect(narrow(comments)).toEqual({ locallibrary: { filters: [], jobs: [] } });
	});

	it('starts what reads a job that only runs beside others', () => {
		const workflow = edited(LOCALLIBRARY, (doc) => doc.addIn(['jobs', 'build', 'steps'], STEP));

		expect(narrow({ [LOCALLIBRARY]: workflow })).toEqual({
			locallibrary: { filters: [], jobs: ['locallibrary_budgets', 'locallibrary_hegel', 'locallibrary_tests'] }
		});
	});

	// #984 changed only the Docker job's cache-to, whose value a pull request never reads.
	it('runs nothing for what only main reads, for #984', () => {
		const docker = read(WEB).replace("'type=gha,mode=min'", "'type=gha,mode=max'");

		const pushStep = edited(WEB, (doc) =>
			doc.addIn(['jobs', 'verify', 'steps'], { if: "github.event_name == 'push' && inputs.verify", ...STEP })
		);

		expect(narrow({ [WEB]: docker })).toEqual({ web: { filters: [], jobs: [] } });
		expect(narrow({ [WEB]: pushStep })).toEqual({ web: { filters: [], jobs: [] } });
	});

	// A `${{ <main only> && a || b }}` value, the shape #984's cache-to had before it moved to a
	// main-only step: a pull request reads only b.
	it("runs a job when a value's pull request side changes, and not for main's side", () => {
		const tagged = (value: string) =>
			edited(WEB, (doc) => doc.addIn(['jobs', 'docker', 'steps'], { with: { tags: value }, ...STEP }));

		const value = (main: string, rest: string) => `\${{ github.ref == 'refs/heads/main' && '${main}' || '${rest}' }}`;

		const before = tagged(value('main', 'pr'));

		expect(changedJobs(before, tagged(value('latest', 'pr')), CALLS.web.jobs)).toEqual([]);
		expect(changedJobs(before, tagged(value('main', 'local')), CALLS.web.jobs)).toEqual(['web_docker']);
	});

	it("runs a step's job when a pull request can run it", () => {
		const either = edited(WEB, (doc) =>
			doc.addIn(['jobs', 'e2e', 'steps'], { if: "github.event_name == 'push' || inputs.e2e", ...STEP })
		);

		expect(narrow({ [WEB]: either })).toEqual({ web: { filters: [], jobs: ['web_e2e'] } });
	});

	it.each<[string, (doc: ReturnType<typeof parseDocument>) => void]>([
		['env', (doc) => doc.setIn(['env', 'CARGO_TERM_COLOR'], 'never')],
		['an input', (doc) => doc.setIn(['on', 'workflow_call', 'inputs', 'linux', 'description'], 'changed')],
		["a job's needs", (doc) => doc.setIn(['jobs', 'hegel', 'needs'], ['build', 'test'])],
		['a new job', (doc) => doc.setIn(['jobs', 'extra'], { 'runs-on': 'ubuntu-latest', steps: [STEP] })]
	])('leaves it to the filters for %s', (_, edit) => {
		expect(narrow({ [LOCALLIBRARY]: edited(LOCALLIBRARY, edit) })).toEqual({});
	});

	it.each([
		['added', 'base'],
		['removed', 'head']
	])('leaves it to the filters for a workflow or config %s', (_, missing) => {
		const shown: Show = (commit, file) => (commit === missing ? undefined : read(file));

		expect(narrowed([LOCALLIBRARY], FILTERS, 'base', 'head', shown)).toEqual({});
		expect(narrowed([CONFIG], FILTERS, 'base', 'head', shown)).toEqual({});
	});

	it("runs a removed job's outputs, which start nothing of it", () => {
		const workflow = edited(LOCALLIBRARY, (doc) => doc.deleteIn(['jobs', 'semver']));

		expect(narrow({ [LOCALLIBRARY]: workflow })).toEqual({
			locallibrary: { filters: [], jobs: ['locallibrary_semver'] }
		});
	});

	it('runs nothing for a comment in cargo config alone', () => {
		expect(narrow({ [CONFIG]: `# A comment.\n${read(CONFIG)}` })).toEqual({ locallibrary: { filters: [], jobs: [] } });
	});

	it('leaves it to the filters for a change to what cargo reads', () => {
		expect(narrow({ [CONFIG]: `${read(CONFIG)}\n[build]\nrustflags = ["-Dwarnings"]\n` })).toEqual({});
	});

	it("keeps the call's filters that the rest of the change matches, and only those", () => {
		const workflow = edited(LOCALLIBRARY, (doc) => doc.addIn(['jobs', 'hegel', 'steps'], STEP));
		const filters = (also: string) => narrow({ [LOCALLIBRARY]: workflow }, [also]).locallibrary?.filters;

		expect(filters('crates/locallibrary/src/lib.rs')).toEqual(
			expect.arrayContaining(['locallibrary', 'locallibrary_release'])
		);
		expect(filters('crates/locallibrary/src/lib.rs')).not.toContain('locallibrary_deny');
		// Of the ways a file changed, any counts.
		expect(narrow({ [WEB]: `# A comment.\n${read(WEB)}` }, ['apps/locallibrary/docs/new.md']).web?.filters).toEqual(
			expect.arrayContaining(['web_e2e', 'web_docker', 'web_lighthouse'])
		);
		// A web file starts none of locallibrary's.
		expect(filters('apps/web/src/lib/x.ts')).toEqual([]);
	});

	it('names every job of each workflow, and only changes outputs ci.yml has', () => {
		// SAFETY: ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
		const outputs = Object.keys(
			(
				parseDocument(read('.github/workflows/ci.yml')).toJS() as {
					jobs: { changes: { outputs: Record<string, string> } };
				}
			).jobs.changes.outputs
		);

		for (const { workflow, jobs } of Object.values(CALLS)) {
			// SAFETY: a workflow, whose jobs are a map of ids to jobs.
			const defined = Object.keys(
				(parseDocument(read(workflow)).toJS() as { jobs: Record<string, { name?: string }> }).jobs
			);

			expect(Object.keys(jobs).toSorted()).toEqual(defined.toSorted());
			expect(outputs).toEqual(expect.arrayContaining(Object.values(jobs).flat()));
		}
	});
});

describe('the wiring command', () => {
	const start = process.cwd();
	const ci = read('.github/workflows/ci.yml');
	const workflow = read(LOCALLIBRARY);

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			encoding: 'utf8'
		});

	// In a repository with this one's ci.yml, for its filters, and two commits of locallibrary-ci.yml.
	it('prints how a commit narrows each call it wires', () => {
		const dir = mkdtempSync(join(tmpdir(), 'wiring-'));

		try {
			process.chdir(dir);
			git('init', '-q');
			mkdirSync('.github/workflows', { recursive: true });
			writeFileSync('.github/workflows/ci.yml', ci);
			writeFileSync(LOCALLIBRARY, workflow);
			git('add', '.');
			git('commit', '-q', '-m', 'base');
			writeFileSync(LOCALLIBRARY, `# A comment.\n${workflow}`);
			git('commit', '-q', '-am', 'head');

			expect(run(['wiring', 'HEAD^1', 'HEAD'])).toEqual({
				lines: ['locallibrary={"filters":[],"jobs":[]}'],
				ok: true
			});
			expect(run(['wiring', 'HEAD', 'HEAD'])).toEqual({ lines: [], ok: true });
			expect(show('HEAD', LOCALLIBRARY)).toContain('# A comment.');
			expect(show('HEAD', 'no-such-file')).toBeUndefined();
		} finally {
			process.chdir(start);
			rmSync(dir, { recursive: true });
		}
	});

	it('says how to call it', () => {
		expect(run(['wiring', 'HEAD'])).toEqual({ lines: ['usage: cli.ts wiring <base> <head>'], ok: false });
	});
});
