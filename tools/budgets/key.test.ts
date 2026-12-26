import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { measurementKey, run } from './key.ts';

const ci = readFileSync('.github/workflows/ci.yml', 'utf8');

const workflow = readFileSync('.github/workflows/locallibrary-ci.yml', 'utf8');

describe('the key', () => {
	const start = process.cwd();
	let dir: string;

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			encoding: 'utf8'
		}).trim();

	const write = (path: string, text: string) => {
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, text);
	};

	const commit = (message: string) => {
		git('add', '.');
		git('commit', '-q', '--allow-empty', '-m', message);

		return git('rev-parse', 'HEAD');
	};

	// A repository with this one's ci.yml, so the key reads the real filters, and a file of each kind.
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'key-'));
		process.chdir(dir);
		git('init', '-q');
		write('.github/workflows/ci.yml', ci);
		write('crates/loclib-audio/src/lib.rs', 'fn a() {}');
		write('apps/web/src/app.ts', 'export {};');
		commit('first');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	const keyAfter = (path: string, text = 'changed') => {
		write(path, text);

		return measurementKey(commit(path), 'budgets', 'runner');
	};

	it('is the same for an empty commit, as a Budget-Raise commit of its own is', () => {
		const before = measurementKey('HEAD', 'budgets', 'runner');

		git('commit', '-q', '--allow-empty', '-m', 'chore: raise', '--trailer', 'Budget-Raise: cli/check +5: why');

		expect(measurementKey('HEAD', 'budgets', 'runner')).toBe(before);
		expect(before).toMatch(/^measured-budgets-[0-9a-f]{64}$/);
	});

	it.each([
		['the website', 'apps/web/src/app.ts'],
		['a guide', 'apps/locallibrary/docs/drives.md'],
		["the budget tools' tests", 'tools/budgets/budgets.test.ts'],
		['another tool', 'tools/queue/windows.ts'],
		['another workflow', '.github/workflows/web-ci.yml']
	])("doesn't change for a change to %s, which no measurement reads", (_, path) => {
		const before = measurementKey('HEAD', 'budgets', 'runner');

		expect(keyAfter(path)).toBe(before);
	});

	it.each([
		['Rust code', 'crates/loclib-audio/src/lib.rs'],
		['the lockfile', 'Cargo.lock'],
		['the toolchain', 'rust-toolchain.toml'],
		["cargo's config", '.cargo/config.toml'],
		['the measuring script', 'tools/budgets/measure-release.sh'],
		['the release action', '.github/actions/release-budgets/action.yml'],
		['the apt packages action', '.github/actions/apt-packages/action.yml'],
		['the workflow the jobs run in', '.github/workflows/locallibrary-ci.yml'],
		['the workflow that calls them', '.github/workflows/ci.yml'],
		['the frame test', 'apps/locallibrary/src/tui/frames/tests.rs'],
		['the fixture the release commands run on', 'crates/locallibrary/tests/fixtures/rekordcrate/large/export.pdb'],
		['Markdown a test reads', 'apps/locallibrary/docs/player.md'],
		["a crate's README", 'crates/loclib-audio/README.md'],
		['a budget', 'benchmarks/budgets/cli.json'],
		['the Node version', '.node-version']
	])('changes for a change to %s', (_, path) => {
		const before = measurementKey('HEAD', 'budgets', 'runner');

		expect(keyAfter(path, path.endsWith('/ci.yml') ? `${ci}\n# changed\n` : 'changed')).not.toBe(before);
	});

	it("changes when a file's mode does", () => {
		write('tools/budgets/measure-archive.sh', 'echo');
		const before = measurementKey(commit('script'), 'budgets', 'runner');

		chmodSync('tools/budgets/measure-archive.sh', 0o755);

		expect(measurementKey(commit('mode'), 'budgets', 'runner')).not.toBe(before);
	});

	it('changes with the runner, and is named for the measurement', () => {
		const key = measurementKey('HEAD', 'budgets', 'image ubuntu24 1');

		expect(measurementKey('HEAD', 'budgets', 'image ubuntu24 2')).not.toBe(key);
		expect(measurementKey('HEAD', 'release-budgets', 'image ubuntu24 1')).toBe(
			key.replace('measured-budgets-', 'measured-release-budgets-')
		);
	});

	it('is printed for the step outputs', () => {
		writeFileSync('runner.txt', 'runner');

		expect(run(['key', 'HEAD', 'budgets', 'runner.txt'])).toEqual({
			lines: [`key=${measurementKey('HEAD', 'budgets', 'runner')}`],
			ok: true
		});
	});

	describe("a base measured by another commit's tooling", () => {
		const keyOf = (base: string, by: string) => {
			writeFileSync('runner.txt', 'runner');

			return run(['key', base, 'budgets-base', 'runner.txt', by]).lines[0];
		};

		it('is named for it, and differs from the key the base alone has', () => {
			expect(keyOf('HEAD', 'HEAD')).toMatch(/^key=measured-budgets-base-[0-9a-f]{64}$/);
			expect(keyOf('HEAD', 'HEAD')).not.toBe(`key=${measurementKey('HEAD', 'budgets-base', 'runner')}`);
		});

		it.each([
			['the measuring script', 'tools/budgets/measure-release.sh'],
			['an action', '.github/actions/release-budgets/action.yml'],
			['the workflow', '.github/workflows/locallibrary-ci.yml']
		])("changes when the measuring commit's %s does", (_, path) => {
			const base = git('rev-parse', 'HEAD');
			const before = keyOf(base, 'HEAD');

			write(path, 'changed');

			expect(keyOf(base, commit(path))).not.toBe(before);
		});

		it("doesn't change for the measuring commit's code, which the base's own key covers", () => {
			const base = git('rev-parse', 'HEAD');
			const before = keyOf(base, 'HEAD');

			write('crates/loclib-audio/src/lib.rs', 'fn b() {}');

			expect(keyOf(base, commit('code'))).toBe(before);
		});
	});

	it.each([
		[[]],
		[['key', 'HEAD', 'budgets']],
		[['key', 'HEAD', 'budgets', 'runner.txt', 'HEAD', 'extra']],
		[['baseline', 'HEAD', 'budgets', 'runner.txt']]
	])('%j prints how to use it', (args) => {
		expect(run(args)).toEqual({
			lines: ['usage: cli.ts key <commit> <name> <runner-file> [<measured-by>]'],
			ok: false
		});
	});
});

describe('runner.sh', () => {
	const script = join(import.meta.dirname, 'runner.sh');
	let bin: string;

	// A rustc and a valgrind that print a version, and the image's variables. stderr is kept, for
	// the error each failure names.
	const env = (overrides: Record<string, string> = {}) => ({
		PATH: `${bin}:/usr/bin:/bin`,
		ImageOS: 'ubuntu24',
		ImageVersion: '20261123.1',
		...overrides
	});

	const tool = (name: string, body: string) => {
		writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
		chmodSync(join(bin, name), 0o755);
	};

	const runs = (args: string[], overrides?: Record<string, string>) =>
		execFileSync(script, args, { encoding: 'utf8', env: env(overrides), stdio: ['ignore', 'pipe', 'pipe'] });

	beforeEach(() => {
		bin = mkdtempSync(join(tmpdir(), 'runner-'));
		tool('rustc', 'printf "rustc 1.100.1\\nhost: x86_64-unknown-linux-gnu\\n"');
		tool('valgrind', 'echo valgrind-3.22.0');
	});
	afterEach(() => {
		rmSync(bin, { recursive: true });
	});

	it('names the image, the kernel, the toolchain and each tool', () => {
		const kernel = execFileSync('uname', ['-r'], { encoding: 'utf8' }).trim();

		expect(runs(['valgrind']).split('\n')).toEqual([
			'image ubuntu24 20261123.1',
			`kernel ${kernel}`,
			'rustc 1.100.1',
			'host: x86_64-unknown-linux-gnu',
			'valgrind valgrind-3.22.0',
			''
		]);
	});

	it.each([
		['a tool is missing', ['no-such-tool'], {}, 'no-such-tool: command not found'],
		['the image is unknown', [], { ImageVersion: '' }, 'ImageVersion']
	])('fails when %s', (_, args, overrides, message) => {
		expect(() => runs(args, overrides)).toThrow(message);
	});

	it("fails when the toolchain can't say its version", () => {
		tool('rustc', 'echo "rustc broke" >&2; exit 1');

		expect(() => runs([])).toThrow('rustc broke');
	});
});

// Which of a job's steps run, by their `if`s, for the forms these jobs use: strings, `steps.*` and
// `github.*` names, ! == != && || and parentheses, and the status functions.
type Step = {
	id?: string;
	if?: string;
	uses?: string;
	run?: string;
	env?: Record<string, string>;
	with?: Record<string, string>;
};

// Every value as a string, with true as 'true' and false as the empty string.
const bool = (value: boolean) => (value ? 'true' : '');

function holds(condition: string | undefined, names: Map<string, string>): boolean {
	if (condition === undefined) return true;

	const expression = condition.replace(/^\$\{\{([\s\S]*)\}\}$/, '$1');
	const tokens = expression.match(/'[^']*'|==|!=|&&|\|\||!|\(|\)|[\w.-]+(?:\(\))?/g) ?? [];
	let at = 0;

	const atom = (): string => {
		const token = tokens[at++] ?? '';

		if (token === '(') {
			const inner = or();

			at++;

			return inner;
		}

		if (token.startsWith("'")) return token.slice(1, -1);

		// `failed` in `names` says a step before failed, as failure() and success() see it.
		if (token.endsWith('()')) {
			const failed = names.get('failed') === 'true';

			return bool(token === 'always()' || (token === 'failure()' ? failed : token === 'success()' && !failed));
		}

		return names.get(token) ?? '';
	};

	const compared = (): string => {
		const left = atom();
		const operator = tokens[at];

		if (operator !== '==' && operator !== '!=') return left;

		at++;
		const same = left === atom();

		return bool(operator === '==' ? same : !same);
	};

	const not = (): string => {
		if (tokens[at] !== '!') return compared();

		at++;

		return bool(not() === '');
	};

	const and = (): string => {
		let value = not();

		while (tokens[at] === '&&') {
			at++;
			const right = not();

			value = bool(value !== '' && right !== '');
		}

		return value;
	};

	const or = (): string => {
		let value = and();

		while (tokens[at] === '||') {
			at++;
			const right = and();

			value = bool(value !== '' || right !== '');
		}

		return value;
	};

	return or() !== '';
}

describe('the budget jobs', () => {
	// SAFETY: locallibrary-ci.yml is the repository's own workflow, which actionlint checks.
	const jobs = (parse(workflow) as { jobs: Record<string, { steps: Step[] }> }).jobs;

	const measures = ({ run: command = '', uses = '', with: inputs = {} }: Step) =>
		command.includes('measure-archive.sh tests.tar.zst') ||
		(uses.startsWith('actions/download-artifact') && inputs.name === 'tests') ||
		(uses === './.github/actions/release-budgets' && inputs.root === undefined);

	// What measures a base no run measured.
	const measuresBase = ({ run: command = '', uses = '', with: inputs = {} }: Step) =>
		command.includes('base.tar.zst') || (uses === './.github/actions/release-budgets' && inputs.root !== undefined);

	const judges = ({ run: command = '' }: Step) => /cli\.ts (check|raises|current|baseline) /.test(command);

	const caches = (kind: 'restore' | 'save', path: string) => (step: Step) =>
		(step.uses ?? '').startsWith(`actions/cache/${kind}`) && step.with?.path === path;

	const saves = caches('save', 'target/budgets');

	const savesBase = caches('save', 'target/budgets-base');

	// Where a failed step leaves the frames' profiles for upload.
	const uploadsProfiles = ({ uses = '', with: inputs = {} }: Step) =>
		uses.startsWith('actions/upload-artifact') && inputs.name === 'frame-profiles';

	// The steps that run for `event` when the cache has the head's measurement (`hit`) or not, and the
	// base's (`baseHit`), with no run having measured the base unless `found`, and the head within
	// that run's numbers unless `over`: in the frames' job, and with every step passing unless `failed`.
	const ran = (
		steps: Step[],
		event: string,
		hit: boolean,
		failed = false,
		{ baseHit = false, found = false, over = false } = {}
	) => {
		const names = new Map([
			['github.event_name', event],
			['matrix.part', 'frames'],
			['failed', String(failed)]
		]);

		return steps.filter((step) => {
			const runs = holds(step.if, names);

			if (step.id !== undefined) names.set(`steps.${step.id}.outcome`, runs ? 'success' : 'skipped');

			if (runs && step.id === 'measured') names.set('steps.measured.outputs.cache-hit', String(hit));

			if (runs && step.id === 'measured-base') names.set('steps.measured-base.outputs.cache-hit', String(baseHit));

			if (runs && step.id === 'baseline') names.set('steps.baseline.outputs.found', String(found));

			if (runs && step.id === 'artifact-check') names.set('steps.artifact-check.outputs.over', String(over));

			return runs;
		});
	};

	it("uploads the frames' callgrind profiles, from where measuring leaves them, only once a step failed", () => {
		const steps = jobs['release-budgets']?.steps ?? [];
		const measure = steps.find((step) => measures(step) && step.uses !== undefined);
		const upload = steps.find(uploadsProfiles);

		expect(measure?.env?.PROFILES).toBe(`\${{ github.workspace }}/${upload?.with?.path}`);
		expect(steps.indexOf(upload ?? {})).toBeGreaterThan(steps.indexOf(measure ?? {}));
		expect(ran(steps, 'pull_request', false, true).filter(uploadsProfiles)).toEqual([upload]);
		expect(ran(steps, 'pull_request', false).filter(uploadsProfiles)).toEqual([]);
	});

	// LOC-1232: a head over only on instruction counts against another run's numbers may be over only
	// because that run had another CPU.
	describe("release-budgets, with a head over another run's numbers", () => {
		const steps = jobs['release-budgets']?.steps ?? [];
		const baseKey = steps.find((step) => step.id === 'base-key');

		it('measures the base on a miss, saves it, and judges against it', () => {
			const over = ran(steps, 'pull_request', true, false, { found: true, over: true });
			const check = steps.findLastIndex((step) => step.run?.includes('cli.ts check'));

			expect(over.filter(measuresBase)).toEqual(steps.filter(measuresBase));
			expect(over.filter(savesBase)).toEqual(steps.filter(savesBase));
			expect(over).toContain(steps[check]);
			expect(over.filter(judges)).toEqual(steps.filter(judges));
		});

		it('judges the same base again on a hit, and neither measures nor saves it', () => {
			const hit = ran(steps, 'pull_request', true, false, { baseHit: true, found: true, over: true });

			expect(hit.filter(measuresBase)).toEqual([]);
			expect(hit.filter(savesBase)).toEqual([]);
		});

		// Run as the step runs, it prints the base's key for this runner.
		const keyed = (over: string) => {
			const temp = mkdtempSync(join(tmpdir(), 'base-key-'));

			writeFileSync(join(temp, 'runner.txt'), 'runner\n');
			execFileSync('bash', ['-e', '-c', baseKey?.run ?? ''], {
				env: {
					...process.env,
					ARTIFACT: 'release-budgets',
					BASE: 'HEAD',
					GITHUB_OUTPUT: join(temp, 'output'),
					HEAD_KEY: 'measured-release-budgets-head',
					OVER: over,
					RUNNER_TEMP: temp
				}
			});
			const output = readFileSync(join(temp, 'output'), 'utf8');

			rmSync(temp, { recursive: true });

			return output;
		};

		it("keys the base by the head's key only when the head was over, so a base no run measured is reused", () => {
			expect(baseKey?.env?.OVER).toBe('${{ steps.artifact-check.outputs.over }}');
			expect(keyed('')).toBe(keyed('false'));
			expect(keyed('true')).not.toBe(keyed(''));
			const temp = mkdtempSync(join(tmpdir(), 'runner-'));

			writeFileSync(join(temp, 'runner.txt'), 'runner\n');
			const plain = run(['key', 'HEAD', 'release-budgets-base', join(temp, 'runner.txt'), 'HEAD']).lines[0];

			rmSync(temp, { recursive: true });
			expect(keyed('')).toBe(`${plain}\n`);
		});
	});

	describe.each(['budgets', 'release-budgets'])('%s', (name) => {
		const steps = jobs[name]?.steps ?? [];
		const measuring = steps.filter(measures);
		const judging = steps.filter(judges);
		// What judges only when a run measured the base, so not on these runs.
		const whenFound = (step: Step) => step.id === 'artifact-check';
		const measuringBase = steps.filter(measuresBase);
		const notice = steps.filter((step) => step.run?.includes('title=Measurement reused'));
		const baseNotice = steps.filter((step) => step.run?.includes('title=Base measurement reused'));
		const check = steps.findIndex((step) => step.run?.includes('cli.ts check'));
		// The check that judges against a base this job measured.
		const checkBase = steps.findLastIndex((step) => step.run?.includes('cli.ts check'));

		it('has steps that measure and steps that judge', () => {
			expect(measuring.length).toBeGreaterThan(0);
			expect(measuringBase.length).toBeGreaterThan(0);
			expect(judging.length).toBeGreaterThan(1);
			expect(notice).toHaveLength(1);
			expect(baseNotice).toHaveLength(1);
		});

		it("measures on a pull request's miss, and saves what it measured before judging it", () => {
			const missed = ran(steps, 'pull_request', false);
			const save = steps.findIndex(saves);

			expect(missed).toEqual(
				steps.filter(
					(step) => !notice.includes(step) && !baseNotice.includes(step) && !uploadsProfiles(step) && !whenFound(step)
				)
			);
			expect(save).toBeGreaterThan(Math.max(...measuring.map((step) => steps.indexOf(step))));
			expect(save).toBeLessThan(check);
		});

		it("measures a base no run measured on the cache's miss, and saves it before judging it", () => {
			const save = steps.findIndex(savesBase);

			expect(ran(steps, 'pull_request', true).filter(measuresBase)).toEqual(measuringBase);
			expect(save).toBeGreaterThan(Math.max(...measuringBase.map((step) => steps.indexOf(step))));
			expect(save).toBeLessThan(checkBase);
		});

		it('judges the same base again on a hit, and neither measures nor saves it', () => {
			const hit = ran(steps, 'pull_request', true, false, { baseHit: true });

			expect(hit.filter(measuresBase)).toEqual([]);
			expect(hit.filter(savesBase)).toEqual([]);
			expect(hit.filter(judges)).toEqual(judging.filter((step) => !whenFound(step)));
			expect(hit).toEqual(expect.arrayContaining(baseNotice));
		});

		it("doesn't read the base's cache when a run measured the base", () => {
			const found = ran(steps, 'pull_request', true, false, { found: true });

			expect(found.filter((step) => step.id === 'base-key' || step.id === 'measured-base' || savesBase(step))).toEqual(
				[]
			);
			expect(found.filter(measuresBase)).toEqual([]);
		});

		it("saves the base under the key and path it restores from, the base's with this commit's tooling", () => {
			const restore = steps.find((step) => step.id === 'measured-base');

			expect(restore?.with).toEqual({ path: 'target/budgets-base', key: '${{ steps.base-key.outputs.key }}' });
			expect(steps.find(savesBase)?.with).toEqual(restore?.with);
			expect(steps.find((step) => step.id === 'base-key')?.run).toMatch(
				/cli\.ts key \S+ "?\S+-base"? "\$RUNNER_TEMP\/(base-)?runner\.txt" HEAD /
			);
		});

		it("takes a run's numbers for the base only when this commit's scripts count as the base's did", () => {
			expect(steps.find((step) => step.id === 'baseline')?.run).toMatch(
				/cli\.ts baseline .+ target\/budgets-base HEAD >> "\$GITHUB_OUTPUT"$/
			);
		});

		it('judges again on a hit, and neither measures nor saves', () => {
			const hit = ran(steps, 'pull_request', true);

			expect(hit.filter(measures)).toEqual([]);
			expect(hit.filter(saves)).toEqual([]);
			expect(hit.filter(judges)).toEqual(judging.filter((step) => !whenFound(step)));
			expect(hit).toEqual(expect.arrayContaining(notice));
		});

		it.each(['merge_group', 'push'])('always measures on a %s, and never reads or saves the cache', (event) => {
			const all = ran(steps, event, true);

			expect(all.filter(measures)).toEqual(measuring);
			expect(
				all.filter((step) => step.uses?.startsWith('actions/cache') || step.id === 'key' || step.id === 'base-key')
			).toEqual([]);
			expect(all).not.toEqual(expect.arrayContaining(notice));
		});

		it('saves under the key and path it restores from, and restores only that key', () => {
			const restore = steps.find((step) => step.id === 'measured');
			const save = steps.find(saves);

			expect(restore?.with).toEqual({ path: 'target/budgets', key: '${{ steps.key.outputs.key }}' });
			expect(save?.with).toEqual(restore?.with);
		});
	});
});
