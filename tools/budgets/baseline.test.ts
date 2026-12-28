import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { format } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { commands, spawnGroup, stopTokens } from '../policy/run-steps.ts';
import { run } from './baseline.ts';

// ci.yml with the filter the tests look back by.
const CI = `jobs:
  changes:
    steps:
      - uses: actions/checkout
      - id: filter
        with:
          filters: |
            sizes:
              - 'src/**'
              - '!**/*.md'
`;

// 4,000 screenshots with 270-character names, about 1.1 MB of `git log --name-only`, in 50 folders:
// fast-import took 0.9 s of CPU to put 4,000 in one.
const SHOTS = Array.from(
	{ length: 4000 },
	(_, i) => `shots/${'s'.repeat(130)}/${i % 50}/${String(i).padStart(130, '0')}.png`
);

// Files a head changes after `base` in the measured-by tests: two count differently, two don't.
const MEASURED_BY = [
	'tools/budgets/cachegrind.sh',
	'.github/actions/release-budgets/action.yml',
	'tools/budgets/budgets.ts',
	'src/a.rs'
];

/**
 * Makes in `repo` every history the tests walk, in one git fast-import (made a commit at a time, with
 * three git processes each, a test's took more than its 5 seconds on a busy machine), and gives each
 * commit's hash by what the tests call it.
 */
function histories(repo: string) {
	// Mark 1 is the screenshots' empty blob.
	const stream = ['blob', 'mark :1', 'data 0', ''];
	let marks = 1;

	/** A commit after `from` (a root without one) that makes `changes`, fast-import's `M` lines: its mark. */
	const commit = (from: number | undefined, changes: string[]) => {
		marks += 1;
		stream.push(
			`commit refs/heads/${marks}`,
			`mark :${marks}`,
			'committer t <t@t> 0 +0000',
			'data 0',
			...(from === undefined ? [] : [`from :${from}`]),
			...changes,
			''
		);

		return marks;
	};

	const file = (path: string, content: string) => [`M 644 inline ${path}`, `data ${content.length}`, content];

	const measured = commit(undefined, file('src/a.rs', '1'));
	const docs = commit(measured, file('src/a.md', 'docs'));
	const code = commit(measured, file('src/a.rs', '2'));
	const codeDocs = commit(code, file('src/a.md', 'docs'));

	// 25 commits that change only web.ts.
	const web = Array.from({ length: 25 }).reduce<number>(
		(last, _, i) => commit(last, file('web.ts', String(i))),
		measured
	);

	const screens = commit(
		measured,
		SHOTS.map((name) => `M 644 :1 ${name}`)
	);

	const base = commit(undefined, [
		...file('tools/budgets/cachegrind.sh', 'valgrind'),
		...file('tools/budgets/budgets.ts', 'check')
	]);

	const by = MEASURED_BY.map((changed) => [changed, commit(base, file(changed, 'changed'))] as const);

	const exported = join(repo, '.git', 'marks');

	execFileSync('git', ['fast-import', '--quiet', `--export-marks=${exported}`], {
		cwd: repo,
		input: stream.join('\n')
	});

	// `:<mark> <hash>` a line.
	const hashes = new Map(
		readFileSync(exported, 'utf8')
			.trim()
			.split('\n')
			.map((line) => {
				const [mark = '', hash = ''] = line.split(' ');

				return [mark, hash];
			})
	);

	const hash = (mark: number) => hashes.get(`:${mark}`) ?? '';

	return {
		measured: hash(measured),
		docs: hash(docs),
		code: hash(code),
		codeDocs: hash(codeDocs),
		web: hash(web),
		screens: hash(screens),
		base: hash(base),
		by: new Map(by.map(([changed, mark]) => [changed, hash(mark)]))
	};
}

describe('the command', () => {
	const start = process.cwd();
	const path = process.env.PATH;
	let dir: string;
	// What the command printed on stderr, its annotations, kept out of the test's own output.
	let printed: string[];

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'baseline-'));
		process.chdir(dir);
		printed = [];
		// Each line as console.error would print it.
		vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => printed.push(format(...args)));
	});
	afterEach(() => {
		vi.restoreAllMocks();
		process.chdir(start);
		process.env.PATH = path;
		rmSync(dir, { recursive: true });
	});

	/** Runs the command with `args`, which should fail, and gives the annotation it failed with. */
	const failedWith = async (args: string[]) => {
		expect(await run(args)).toEqual({ lines: [], ok: false });

		return printed.at(-1);
	};

	describe('baseline', () => {
		let fixture: string;
		let made: ReturnType<typeof histories>;

		beforeAll(() => {
			fixture = mkdtempSync(join(tmpdir(), 'baseline-histories-'));
			execFileSync('git', ['init', '-q', fixture]);
			made = histories(fixture);
		});
		afterAll(() => rmSync(fixture, { recursive: true }));
		// Each test's checkout: the histories, and the ci.yml filterPaths reads from the working tree.
		beforeEach(() => {
			cpSync(join(fixture, '.git'), '.git', { recursive: true });
			mkdirSync('.github/workflows', { recursive: true });
			writeFileSync('.github/workflows/ci.yml', CI);
		});

		// A gh whose listing of the artifact holds the runs named for each commit, `<id>:<event>` (push
		// when no event) with `:expired` for one that expired, and that downloads an artifact from runs
		// whose artifacts/<run> file exists, writing that file's contents as size.json. A lookup fails as
		// gh does (GitHub's reply on stdout, gh's line on stderr) for a run whose event is `missing` (a
		// 404), `hinted` (a 404 with a second line, after a `\r\n`), `limited` (a rate limit), `down` (a
		// 502) or `injected` (a 502 whose stderr has workflow commands' lines). An artifact named
		// `<id>:limited` or `<id>:down` fails its download with a rate limit or a 503, `<id>:none` as gh
		// does for a run with no artifact left, and `<id>:gone` with a 404. A `vanish` run's lookup leaves
		// this gh unable to start again.
		const fakeGh = (runs: Record<string, string[]>, artifacts: string[]) => {
			mkdirSync('bin');
			mkdirSync('events');
			mkdirSync('artifacts');

			const listed = Object.entries(runs).flatMap(([sha, ids]) =>
				ids.map((named) => {
					const [id = '', event = 'push', expired] = named.split(':');

					writeFileSync(join('events', id), event);

					return { expired: expired === 'expired', workflow_run: { id: Number(id), head_sha: sha } };
				})
			);

			// Two pages, as `--paginate --slurp` gives them.
			writeFileSync(
				'listing.json',
				JSON.stringify([{ artifacts: listed.slice(0, 1) }, { artifacts: listed.slice(1) }])
			);

			for (const named of artifacts) {
				const [id = '', failure] = named.split(':');

				writeFileSync(join('artifacts', id), failure ?? `{"binary": ${id}}`);
			}

			writeFileSync(
				'bin/gh',
				`#!/bin/sh
root=${JSON.stringify(dir)}
case "$1 $2" in
  "api --paginate") cat "$root/listing.json" ;;
  "run download")
    [ -f "$root/artifacts/$3" ] || { echo 'no artifact matches any of the names or patterns provided' >&2; exit 1; }
    case "$(cat "$root/artifacts/$3")" in
      limited) echo 'gh: API rate limit exceeded (HTTP 403)' >&2; exit 1 ;;
      down) echo 'gh: Service Unavailable (HTTP 503)' >&2; exit 1 ;;
      none) echo 'no valid artifacts found to download' >&2; exit 1 ;;
      gone) echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
    esac
    mkdir -p "$7"; cp "$root/artifacts/$3" "$7/size.json" ;;
  api*)
    event=$(cat "$root/events/\${2##*/}")
    case "$event" in
      missing) printf '{"message":"Not Found","status":"404"}'; echo 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;
      hinted) printf '{"message":"Not Found","status":"404"}'; printf 'gh: Not Found (HTTP 404)\\r\\n100%% of its logs are gone\\n' >&2; exit 1 ;;
      limited) printf '{"message":"API rate limit exceeded","status":"403"}'; echo 'gh: API rate limit exceeded (HTTP 403)' >&2; exit 1 ;;
      down) printf '{"message":"Bad Gateway"}'; echo 'gh: Bad Gateway (HTTP 502)' >&2; exit 1 ;;
      injected) printf 'gh: Bad Gateway (HTTP 502)\\n  ::warning::injected\\n\\r::warning::x\\n##[warning]x\\n' >&2; exit 1 ;;
      vanish) /bin/chmod a-x "$0"; echo push ;;
      *) echo "$event" ;;
    esac ;;
esac
`
			);
			chmodSync('bin/gh', 0o755);
			process.env.PATH = `${join(dir, 'bin')}:${path}`;
		};

		it("downloads the artifact of the commit's own run, past a run without it", async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['1:merge_group', '2'] }, ['2']);
			expect(await run(['baseline', sha, 'sizes', 'budgets', 'out'])).toEqual({
				lines: ['found=true', `from=${sha}`],
				ok: true
			});
			expect(JSON.parse(readFileSync('out/size.json', 'utf8'))).toEqual({ binary: 2 });
		});
		it("downloads from the next run when GitHub can't find the first", async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5:missing', '6'] }, ['5', '6']);
			expect((await run(['baseline', sha, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=true', `from=${sha}`]);
			expect(JSON.parse(readFileSync('out/size.json', 'utf8'))).toEqual({ binary: 6 });
		});
		it('downloads from the next run when the first has no artifact left', async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5', '6'] }, ['5:none', '6']);
			expect((await run(['baseline', sha, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=true', `from=${sha}`]);
			expect(JSON.parse(readFileSync('out/size.json', 'utf8'))).toEqual({ binary: 6 });
		});
		it("downloads from the next run when GitHub can't find the first by the time it downloads", async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5', '6'] }, ['5:gone', '6']);
			expect((await run(['baseline', sha, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=true', `from=${sha}`]);
			expect(JSON.parse(readFileSync('out/size.json', 'utf8'))).toEqual({ binary: 6 });
		});
		it("says why it skipped a run on stderr, keeping stdout to the step's outputs", () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['4', '5:hinted', '6'] }, ['6']);

			// The command as CI runs it, a child process, since stdout is what the workflows send to
			// $GITHUB_OUTPUT. spawnGroup kills it, and the stand-ins it started, should it hang.
			const args = [join(import.meta.dirname, 'cli.ts'), 'baseline', sha, 'sizes', 'budgets', 'out'];
			const { status, stdout, stderr } = spawnGroup(process.execPath, args, { encoding: 'utf8' });

			expect({ status, stdout }).toEqual({ status: 0, stdout: `found=true\nfrom=${sha}\n` });

			// One line each, with `%`, `\r` and `\n` escaped, as a workflow command reads its data.
			expect(stderr).toBe(
				[
					'::warning title=Baseline run skipped::run 4 has no budgets: no artifact matches any of the names or patterns provided',
					"::warning title=Baseline run skipped::GitHub can't find run 5: gh: Not Found (HTTP 404)%0D%0A100%25 of its logs are gone",
					''
				].join('\n')
			);
		});
		it('fails with its stack and an error annotation that says why', async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5:limited'] }, ['5']);

			const annotation = await failedWith(['baseline', sha, 'sizes', 'budgets', 'out']);
			const log = printed.join('\n');

			expect(annotation).toBe(
				'::error title=Baseline lookup failed::Command failed: gh api repos/{owner}/{repo}/actions/runs/5 --jq .event%0Agh: API rate limit exceeded (HTTP 403)'
			);
			expect(commands(log)).toEqual([annotation]);
			expect(log).toContain('Error: Command failed: gh api repos/{owner}/{repo}/actions/runs/5 --jq .event\n');
		});
		it("runs no workflow command that gh's stderr holds", async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5:injected'] }, ['5']);

			const annotation = await failedWith(['baseline', sha, 'sizes', 'budgets', 'out']);
			const log = printed.join('\n');

			// The stack prints gh's stderr as it came.
			expect(log).toContain('\n  ::warning::injected\n\r::warning::x\n##[warning]x\n');
			expect(commands(log)).toEqual([annotation]);
			expect(annotation).toBe(
				'::error title=Baseline lookup failed::Command failed: gh api repos/{owner}/{repo}/actions/runs/5 --jq .event%0Agh: Bad Gateway (HTTP 502)%0A  ::warning::injected%0A%0D::warning::x%0A##[warning]x'
			);
		});
		it('stops workflow commands with a new random token each time', async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5:limited'] }, ['5']);
			await failedWith(['baseline', sha, 'sizes', 'budgets', 'out']);
			await failedWith(['baseline', sha, 'sizes', 'budgets', 'out']);

			const tokens = stopTokens(printed.join('\n'));

			expect(tokens).toHaveLength(2);
			expect(tokens[0]).not.toBe(tokens[1]);
		});
		it.each([
			{ failure: 'a rate-limited lookup', runs: ['5:limited', '6'], artifacts: ['5', '6'], status: '(HTTP 403)' },
			{ failure: 'a lookup GitHub fails', runs: ['5:down', '6'], artifacts: ['5', '6'], status: '(HTTP 502)' },
			{ failure: 'a rate-limited download', runs: ['5', '6'], artifacts: ['5:limited', '6'], status: '(HTTP 403)' },
			{ failure: 'a download GitHub fails', runs: ['5', '6'], artifacts: ['5:down', '6'], status: '(HTTP 503)' }
		])('fails on $failure, rather than taking it for no base', async ({ runs, artifacts, status }) => {
			const sha = made.measured;
			fakeGh({ [sha]: runs }, artifacts);
			const annotation = await failedWith(['baseline', sha, 'sizes', 'budgets', 'out']);

			expect(annotation).toMatch(/^::error title=Baseline lookup failed::Command failed: gh /);
			expect(annotation).toContain(status);
		});
		// The lookup of the only run leaves gh unable to start, so its download can't.
		it("fails when gh can't start, rather than taking it for no base", async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['5:vanish'] }, ['5']);

			// Only this gh and what the walk and the fake run on the PATH, so no other gh starts in its place.
			for (const tool of ['git', 'cat']) {
				symlinkSync(execFileSync('which', [tool], { encoding: 'utf8' }).trim(), join('bin', tool));
			}

			process.env.PATH = join(dir, 'bin');
			expect(await failedWith(['baseline', sha, 'sizes', 'budgets', 'out'])).toBe(
				'::error title=Baseline lookup failed::spawnSync gh EACCES'
			);
		});
		it("walks back past commits that don't change the filter's paths", async () => {
			fakeGh({ [made.measured]: ['7'] }, ['7']);
			expect((await run(['baseline', made.docs, 'sizes', 'budgets', 'out'])).lines).toEqual([
				'found=true',
				`from=${made.measured}`
			]);
		});
		it('stops at a commit that changed what the budgets measure', async () => {
			fakeGh({ [made.measured]: ['7'] }, ['7']);
			expect((await run(['baseline', made.code, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=false']);
		});
		it('walks back as far as the history goes past commits that change nothing it measures', async () => {
			const between = execFileSync('git', ['rev-list', '--count', `${made.measured}..${made.web}`], {
				encoding: 'utf8'
			});

			expect(between).toBe('25\n');

			fakeGh({ [made.measured]: ['7'] }, ['7']);
			expect((await run(['baseline', made.web, 'sizes', 'budgets', 'out'])).lines).toEqual([
				'found=true',
				`from=${made.measured}`
			]);
		});
		it('reads a history whose file names outgrow a 1 MiB buffer', async () => {
			expect(SHOTS.join('\n').length).toBeGreaterThan(1024 * 1024);

			fakeGh({ [made.measured]: ['7'] }, ['7']);
			expect((await run(['baseline', made.screens, 'sizes', 'budgets', 'out'])).lines).toEqual([
				'found=true',
				`from=${made.measured}`
			]);
		});
		it("fails when git can't read the history", async () => {
			fakeGh({}, []);
			expect(await failedWith(['baseline', 'no-such-commit', 'sizes', 'budgets', 'out'])).toBe(
				'::error title=Baseline lookup failed::git log no-such-commit exited with 128'
			);
		});
		it('takes the commit that changed what the budgets measure, and goes no further', async () => {
			fakeGh({ [made.code]: ['8'], [made.measured]: ['7'] }, ['7', '8']);
			expect((await run(['baseline', made.codeDocs, 'sizes', 'budgets', 'out'])).lines).toEqual([
				'found=true',
				`from=${made.code}`
			]);
		});
		it('passes over an expired artifact', async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['3:push:expired'] }, ['3']);
			expect((await run(['baseline', sha, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=false']);
		});
		it("passes over a pull request's run, which measured its merge commit", async () => {
			const sha = made.measured;
			fakeGh({ [sha]: ['3:pull_request'] }, ['3']);
			expect((await run(['baseline', sha, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=false']);
		});
		it('finds nothing when no run kept the artifact', async () => {
			const sha = made.measured;
			fakeGh({}, []);
			expect((await run(['baseline', sha, 'sizes', 'budgets', 'out'])).lines).toEqual(['found=false']);
		});

		describe('for a head measured by another commit', () => {
			// The base, which has a run, and a head that changed `file` after it.
			const measuredBy = (file: string) => {
				fakeGh({ [made.base]: ['7'] }, ['7']);

				return [made.base, made.by.get(file)];
			};

			it.each(['tools/budgets/cachegrind.sh', '.github/actions/release-budgets/action.yml'])(
				'finds nothing when %s counts another way there',
				async (file) => {
					const [base = '', head = ''] = measuredBy(file);

					expect((await run(['baseline', base, 'sizes', 'budgets', 'out', head])).lines).toEqual([
						'found=false',
						'counted=differently'
					]);
				}
			);
			it.each(['tools/budgets/budgets.ts', 'src/a.rs'])('downloads as before when it changes %s', async (file) => {
				const [base = '', head = ''] = measuredBy(file);

				expect((await run(['baseline', base, 'sizes', 'budgets', 'out', head])).lines).toEqual([
					'found=true',
					`from=${base}`
				]);
			});
			it("fails when git can't compare them", async () => {
				const [base = ''] = measuredBy('src/a.rs');

				expect(await failedWith(['baseline', base, 'sizes', 'budgets', 'out', 'no-such-commit'])).toBe(
					`::error title=Baseline lookup failed::git diff ${base} no-such-commit exited with 128`
				);
			});
		});
	});

	it.each([
		[[]],
		[['baseline', 'sha', 'filter', 'artifact']],
		[['baseline', 'sha', 'filter', 'artifact', 'dir', 'by', 'extra']],
		[['check', 'a', 'b', 'c']]
	])('%j prints how to use it', async (args) => {
		expect((await run(args)).ok).toBe(false);
	});
});
