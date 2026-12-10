// The share of the lines a branch adds or changes that an lcov report covers, held to
// tools/coverage/patch.json, by the same pinned diff-cover .github/actions/patch-coverage runs it with,
// so a laptop and CI give the same answer:
//
//   node tools/coverage/cli.ts patch <lcov.info> [--root <dir>] [--base <ref>] [--markdown <file>]
//
// <lcov.info> is absolute, or relative to --root, the folder its relative paths start from (the project's own,
// `.` by default). The diff is from where the branch left --base (origin/main by default; CI gives
// HEAD^1, the base its merge commit sits on), with the working tree's changes on top. --markdown
// also writes the report as Markdown, for CI's run summary.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import type { Outcome } from './coverage.ts';

const DIFF_COVER = 'diff-cover==11.0.0';

// pipx is what CI's runners have, and uv's uvx runs the same release.
const RUNNERS: [string, ...string[]][] = [
	['pipx', 'run', '--spec', DIFF_COVER, 'diff-cover'],
	['uvx', '--from', DIFF_COVER, 'diff-cover']
];

const USAGE = 'usage: cli.ts patch <lcov.info> [--root <dir>] [--base <ref>] [--markdown <file>]';

type Patch = { lines_percent: number; exclude: string[] };

/**
 * `lcov` with each relative source path made absolute under `root`: diff-cover matches a report's
 * paths to the diff's only when they're absolute, or relative to the folder it runs in.
 */
export const absolute = (lcov: string, root: string) =>
	lcov.replace(/^SF:(.+)$/gm, (line, path: string) => (isAbsolute(path) ? line : `SF:${resolve(root, path)}`));

/** Runs diff-cover over the report `args` name, with `env`'s PATH, and says whether it passed. */
export function patch(args: string[], env = process.env): Outcome {
	let parsed;

	try {
		parsed = parseArgs({
			args,
			options: {
				root: { type: 'string', default: '.' },
				base: { type: 'string', default: 'origin/main' },
				markdown: { type: 'string' }
			},
			allowPositionals: true
		});
	} catch (error) {
		// SAFETY: parseArgs throws a TypeError for what it can't parse.
		return { lines: [(error as TypeError).message, USAGE], ok: false };
	}

	const {
		positionals: [report, ...extra],
		values: { root, base, markdown }
	} = parsed;

	if (report === undefined || extra.length > 0) return { lines: [USAGE], ok: false };

	// SAFETY: patch.json follows patch.schema.json (tools/schemas/schemas.test.ts checks it).
	const { lines_percent, exclude } = JSON.parse(readFileSync('tools/coverage/patch.json', 'utf8')) as Patch;
	const scratch = mkdtempSync(join(tmpdir(), 'patch-coverage-'));
	const lcov = join(scratch, 'lcov.info');

	// One --exclude with every glob: diff-cover keeps only the last of several.
	const options = [
		lcov,
		`--compare-branch=${base}`,
		`--fail-under=${lines_percent}`,
		...(exclude.length > 0 ? ['--exclude', ...exclude] : []),
		...(markdown === undefined ? [] : ['--format', `markdown:${markdown}`])
	];

	try {
		writeFileSync(lcov, absolute(readFileSync(resolve(root, report), 'utf8'), root));

		for (const [command, ...prefix] of RUNNERS) {
			// A missing command's error has its code.
			const { error, status }: { error?: NodeJS.ErrnoException; status: number | null } = spawnSync(
				command,
				[...prefix, ...options],
				{ stdio: 'inherit', env }
			);

			if (error?.code === 'ENOENT') continue;

			return { lines: [], ok: status === 0 };
		}

		return { lines: [`patch runs ${DIFF_COVER} with pipx or uv: brew install pipx, or brew install uv`], ok: false };
	} finally {
		rmSync(scratch, { recursive: true, force: true });
	}
}
