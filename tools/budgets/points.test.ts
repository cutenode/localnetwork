import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { run } from './creep.ts';

const script = join(import.meta.dirname, 'points.sh');

// In place of gh, for points.sh and for creep, which the test runs in this process: the artifact listing
// prints `<id> <sha>` for each line of $ARTIFACTS, as the real one's --jq does, an artifact's zip is
// $ZIPS/<id>.zip, or a 503 for an id in $FAILING, and a pull request's body is empty.
const gh = `#!/usr/bin/env bash
if [[ $2 == */pulls/* ]]; then exit; fi
for a in "$@"; do case $a in */zip) id=\${a%/zip} && id=\${id##*/} ;; --paginate) cat "$ARTIFACTS" && exit ;; esac; done
if [[ " $FAILING " == *" $id "* ]]; then echo 'gh: HTTP 503' >&2 && exit 1; fi
cat "$ZIPS/$id.zip"
`;

describe('points.sh', () => {
	const start = process.cwd();
	const path = process.env.PATH;
	let dir: string;
	let shas: string[];

	const git = (date: string, ...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			encoding: 'utf8',
			env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
		}).trim();

	// Main measured 1000 bytes before the week, then pull requests 1 to 3 each grew it by 100.
	const merge = (pr: number) => {
		const date = `2026-12-0${pr + 1}T12:00:00Z`;

		git(date, 'checkout', '-qb', `pr-${pr}`);
		git(date, 'commit', '-q', '--allow-empty', '-m', `feat: ${pr}`);
		git(date, 'checkout', '-q', 'main');
		git(date, 'merge', '-q', '--no-ff', `pr-${pr}`, '-m', `Merge pull request #${pr} from cutenode/pr-${pr}`);

		return git(date, 'rev-parse', 'HEAD');
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'points-'));
		process.chdir(dir);
		mkdirSync('bin');
		mkdirSync('zips');
		writeFileSync('bin/gh', gh);
		chmodSync('bin/gh', 0o755);
		process.env.PATH = `${join(dir, 'bin')}:${path}`;
		mkdirSync('benchmarks/budgets', { recursive: true });
		writeFileSync(
			'benchmarks/budgets/size.json',
			JSON.stringify({ job: 'release', metrics: { binary: { allowance: 10, unit: 'bytes', measures: 'The binary.' } } })
		);
		git('2026-11-30T12:00:00Z', 'init', '-qb', 'main');
		git('2026-11-30T12:00:00Z', 'commit', '-q', '--allow-empty', '-m', 'start');
		shas = [git('2026-11-30T12:00:00Z', 'rev-parse', 'HEAD'), merge(1), merge(2), merge(3)];

		for (const id of shas.keys()) {
			mkdirSync(join('zips', `${id}`));
			writeFileSync(join('zips', `${id}`, 'size.json'), JSON.stringify({ binary: 1000 + id * 100 }));
			execFileSync('zip', ['-qj', `zips/${id}.zip`, `zips/${id}/size.json`]);
		}

		writeFileSync('artifacts', shas.map((sha, id) => `${id} ${sha}\n`).join(''));
	});
	afterEach(() => {
		process.chdir(start);
		process.env.PATH = path;
		rmSync(dir, { recursive: true, force: true });
	});

	const points = (failing: number[]) =>
		execFileSync(script, ['budgets', '2026-12-01', 'points'], {
			encoding: 'utf8',
			env: {
				...process.env,
				GITHUB_REPOSITORY: 'cutenode/localnetwork',
				ARTIFACTS: join(dir, 'artifacts'),
				ZIPS: join(dir, 'zips'),
				FAILING: failing.join(' ')
			},
			stdio: ['ignore', 'pipe', 'pipe']
		});

	it('leaves out a commit whose download failed with a warning, and creep counts its pull request with the next one', () => {
		const out = points([2]);

		expect(out).toContain(`::warning title=Measurement skipped::Downloading budgets for ${shas[2]} failed`);
		expect(readdirSync('points')).toEqual([`0000-${shas[0]}`, `0001-${shas[1]}`, `0002-${shas[3]}`]);
		expect(run(['creep', 'release', 'points']).lines).toContain(
			'| size/binary | 300 bytes | 0 | 300 | #3, #2 +200, #1 +100 |'
		);
	});
	it.each([0, 3])('fails when the download for commit %i, an end of the stretch, fails', (failing) => {
		expect(() => points([failing])).toThrow(/HTTP 503/);
	});
});
