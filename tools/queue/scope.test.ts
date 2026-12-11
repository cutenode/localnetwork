// What ci.yml's scope step decides about macOS, Windows and the rest of what waits for the merge
// queue (LOC-1327), and about CodeQL (LOC-1349, LOC-1465), from the step's own script.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// SAFETY: ci.yml is the repository's own workflow, and tools/policy/workflows.rego checks its shape.
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
	jobs: { changes: { steps: { id?: string; run?: string }[] } };
};

const script = ci.jobs.changes.steps.find(({ id }) => id === 'scope')?.run ?? '';

// The step's associative arrays need bash 4, and macOS's own is 3.2.
const bash = Number(execFileSync('bash', ['-c', 'echo "${BASH_VERSINFO[0]}"'], { encoding: 'utf8' }));

describe.skipIf(bash < 4)('the scope step', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'scope-'));
	});
	afterEach(() => {
		rmSync(dir, { recursive: true });
	});

	/** The step's outputs when `filters` matched. */
	const outputs = (env: Record<string, string>, filters: string[]) => {
		const output = join(dir, 'output');
		rmSync(output, { force: true });

		execFileSync('bash', ['-eo', 'pipefail', '-c', script], {
			env: {
				...process.env,
				GITHUB_OUTPUT: output,
				CHANGED_FILES: '0',
				FILTER: JSON.stringify(Object.fromEntries(filters.map((name) => [name, 'true']))),
				DRAFT: '',
				ALL_OS: '',
				QUEUE_CHECKS: '',
				BASE: 'main',
				LAST_PASSED: '',
				WINDOWS_TESTED: '',
				...env
			}
		});

		return readFileSync(output, 'utf8').split('\n');
	};

	/** Which of locallibrary's OSes the step runs, and `called` when it calls its workflow, when `filter` matched. */
	const decided = (env: Record<string, string>, filter = 'locallibrary') => {
		const on = outputs(env, [filter]);

		return ['windows', 'macos']
			.filter((os) => on.includes(`locallibrary_${os}=true`))
			.concat(on.includes('locallibrary=true') ? ['called'] : []);
	};

	it('runs neither on a pull request, Windows with the queue-checks label, and both with all-os', () => {
		expect(decided({ EVENT: 'pull_request' })).toEqual(['called']);
		expect(decided({ EVENT: 'pull_request', QUEUE_CHECKS: 'true' })).toEqual(['windows', 'called']);
		expect(decided({ EVENT: 'pull_request', ALL_OS: 'true' })).toEqual(['windows', 'macos', 'called']);
	});

	it("runs Windows on a pull request by its labels, whatever a group's check says", () => {
		expect(decided({ EVENT: 'pull_request', WINDOWS_TESTED: 'true' })).toEqual(['called']);
		expect(decided({ EVENT: 'pull_request', WINDOWS_TESTED: 'true', QUEUE_CHECKS: 'true' })).toEqual([
			'windows',
			'called'
		]);
	});

	it('runs neither on a draft', () => {
		expect(decided({ EVENT: 'pull_request', DRAFT: 'true', ALL_OS: 'true', QUEUE_CHECKS: 'true' })).toEqual([]);
	});

	it('runs macOS alone on a group whose pull request passed Windows on the same files', () => {
		expect(decided({ EVENT: 'merge_group', WINDOWS_TESTED: 'true' })).toEqual(['macos', 'called']);
	});

	it.each(['false', '', 'TRUE'])('runs both on a group when the check says %j', (WINDOWS_TESTED) => {
		expect(decided({ EVENT: 'merge_group', WINDOWS_TESTED })).toEqual(['windows', 'macos', 'called']);
	});

	it('runs neither on a group that changes none of their code, or a push', () => {
		expect(decided({ EVENT: 'merge_group' }, 'web')).toEqual([]);
		expect(decided({ EVENT: 'push' })).toEqual([]);
	});

	/** Whether a pull request's run measures the release, when `filters` matched. */
	const measures = (env: Record<string, string>, filters: string[]) =>
		outputs({ EVENT: 'pull_request', ...env }, filters).includes('locallibrary_release=true');

	it('measures a pull request that changes what the release budgets measure, and its group (LOC-1407)', () => {
		expect(measures({}, ['locallibrary_release', 'locallibrary_release_code'])).toBe(true);
		expect(outputs({ EVENT: 'merge_group' }, ['locallibrary_release'])).toContain('locallibrary_release=true');
	});

	it("measures no pull request that leaves the release alone, whatever its labels or ci.yml's changes", () => {
		expect(measures({}, ['locallibrary'])).toBe(false);
		expect(measures({ QUEUE_CHECKS: 'true', ALL_OS: 'true' }, ['locallibrary'])).toBe(false);
		expect(measures({}, ['ci'])).toBe(false);
		// Only how the jobs are wired up, which its group measures (LOC-1456).
		expect(measures({}, ['locallibrary_release'])).toBe(false);
	});

	it('measures no draft', () => {
		expect(measures({ DRAFT: 'true' }, ['locallibrary_release', 'locallibrary_release_code'])).toBe(false);
	});

	/** What the step hands codeql.yml when `filters` matched: whether it runs, and what it reuses. */
	const codeql = (env: Record<string, string>, filters: string[] = []) =>
		outputs(env, filters).filter((line) => line.startsWith('codeql'));

	it('runs CodeQL on a pull request into main, reusing the languages it leaves alone', () => {
		expect(codeql({ EVENT: 'pull_request' }, ['codeql_rust'])).toEqual([
			'codeql=true',
			'codeql_unchanged=["actions","javascript-typescript"]',
			'codeql_base='
		]);
		expect(codeql({ EVENT: 'pull_request' }, ['codeql_actions', 'codeql_javascript', 'codeql_rust'])).toContain(
			'codeql_unchanged=[]'
		);
	});

	/** What the step hands codeql.yml for a stacked pull request whose stack changed `stacked` since its merge base with main. */
	const stack = (stacked: string[], filters: string[] = []) =>
		codeql(
			{
				EVENT: 'pull_request',
				BASE: 'bnb/below',
				MAIN_BASE: 'merge-base',
				STACK_FILTER: JSON.stringify(Object.fromEntries(stacked.map((name) => [name, 'true'])))
			},
			filters
		);

	it("runs CodeQL on a stacked pull request, reusing main's analysis of its merge base for the languages the stack leaves alone", () => {
		expect(stack(['codeql_javascript'], ['codeql_javascript'])).toEqual([
			'codeql=true',
			'codeql_unchanged=["actions","rust"]',
			'codeql_base=merge-base'
		]);
	});

	// The layer below changed Rust: the merge commit holds it, so Rust analyses, whatever this layer changed.
	it('analyses a language the stack changed since its merge base with main, even one this layer leaves alone', () => {
		expect(stack(['codeql_rust', 'codeql_javascript'], ['codeql_javascript'])).toContain(
			'codeql_unchanged=["actions"]'
		);
	});

	it('analyses every language of a stacked pull request whose merge base with main it has no word of (LOC-1349)', () => {
		expect(codeql({ EVENT: 'pull_request', BASE: 'bnb/below' }, [])).toEqual([
			'codeql=true',
			'codeql_unchanged=[]',
			'codeql_base='
		]);
	});

	it('runs no CodeQL on a draft, stacked or not', () => {
		expect(codeql({ EVENT: 'pull_request', DRAFT: 'true' })).toContain('codeql=false');
		expect(codeql({ EVENT: 'pull_request', DRAFT: 'true', BASE: 'bnb/below' })).toContain('codeql=false');
	});

	it("runs CodeQL on a group and a push, reusing main's last passed commit's when there is one", () => {
		const group = { EVENT: 'merge_group', BASE: '', LAST_PASSED: 'abc' };

		expect(codeql(group, ['codeql_javascript'])).toEqual([
			'codeql=true',
			'codeql_unchanged=["actions","rust"]',
			'codeql_base=abc'
		]);
		expect(codeql({ EVENT: 'push', BASE: '' })).toEqual(['codeql=true', 'codeql_unchanged=[]', 'codeql_base=']);
	});
});
