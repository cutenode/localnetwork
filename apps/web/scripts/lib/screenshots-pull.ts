import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';

/** The `name:` of .github/workflows/web-screenshots.yml, which is how `gh run view` names a run's workflow. */
export const WORKFLOW = 'Web story screenshots';

/** What that workflow uploads: one tar of every `__screenshots__` folder under apps/web/src. */
export const ARTIFACT = 'story-screenshots';

/** Runs `gh` with these arguments and returns what it printed. */
export type Gh = (args: string[]) => string;

// Every story screenshot, as git and the artifact name them from apps/web.
const SHOTS = ':(glob)src/**/__screenshots__/**';

const SHOT = /^src\/(?:[^/]+\/)*__screenshots__\/.+\.png$/;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Git hands a hook GIT_DIR (from a linked worktree), GIT_INDEX_FILE (pre-commit) and its other repo-local variables, which
// outrank `cwd`: run under one, as lefthook's pre-push runs this file's tests, every git here would act on the hook's
// repo instead of `app`'s.
const REPO_ENV = new Set(execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).split('\n'));

const env = () => Object.fromEntries(Object.entries(process.env).filter(([name]) => !REPO_ENV.has(name)));

const git = (app: string, ...args: string[]) =>
	execFileSync('git', args, { cwd: app, env: env(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });

const entries = (dir: string) =>
	readdirSync(dir, { recursive: true, withFileTypes: true }).map((entry) => ({
		entry,
		path: relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/')
	}));

/** Unpacks the artifact's tar into `into` and returns how many screenshots it held, or throws on anything in it that
 *  isn't a PNG in a `__screenshots__` folder under src, before a file of the checkout is touched. */
const unpack = (tar: string, into: string) => {
	execFileSync('tar', ['-xf', tar, '-C', into], { stdio: 'inherit' });

	const unpacked = entries(into);

	const wrong = unpacked.filter(({ entry, path }) =>
		entry.isDirectory()
			? path !== 'src' && !path.startsWith('src/')
			: !entry.isFile() || !SHOT.test(path) || !readFileSync(join(into, path)).subarray(0, PNG.length).equals(PNG)
	);

	if (wrong.length > 0)
		throw new Error(`The artifact holds more than screenshots: ${wrong.map(({ path }) => path).join(', ')}`);

	const count = unpacked.filter(({ entry }) => entry.isFile()).length;

	// The workflow fails rather than upload none, so an empty one isn't its.
	if (count === 0) throw new Error('The artifact holds no screenshots');

	return count;
};

/**
 * Puts the story screenshots run `run` of web-screenshots.yml drew in place of every `__screenshots__` folder under
 * `app`'s src, so a story that's gone takes its screenshots with it, and with `commit`, commits them, and only them,
 * through the hooks. Refuses a run of another workflow or one that didn't succeed, and an artifact with anything but
 * screenshots in it, before changing anything.
 */
export function pullScreenshots({ app, run, gh, commit }: { app: string; run: string; gh: Gh; commit: boolean }) {
	// SAFETY: `gh run view --json` prints an object with the fields it was asked for.
	const { workflowName, headSha, conclusion } = JSON.parse(
		gh(['run', 'view', run, '--json', 'workflowName,headSha,conclusion'])
	) as { workflowName: string; headSha: string; conclusion: string };

	// web-ci.yml uploads the images of a failed comparison too, and a run that didn't finish drew some stories or none.
	if (workflowName !== WORKFLOW)
		throw new Error(`Run ${run} is ${workflowName}, not ${WORKFLOW} (web-screenshots.yml)`);

	if (conclusion !== 'success') throw new Error(`Run ${run} ${conclusion ? `ended ${conclusion}` : "hasn't finished"}`);

	// Drawn from another commit, they show that commit's stories: a commit since may have changed how one looks.
	const here = git(app, 'rev-parse', 'HEAD').trim();

	if (headSha !== here)
		console.warn(`Run ${run} drew ${headSha.slice(0, 9)}, and this checkout is at ${here.slice(0, 9)}.`);

	const download = mkdtempSync(join(tmpdir(), 'screenshots-'));

	try {
		gh(['run', 'download', run, '--name', ARTIFACT, '--dir', download]);

		const unpacked = join(download, 'unpacked');

		mkdirSync(unpacked);
		const count = unpack(join(download, 'screenshots.tar'), unpacked);

		const folders = entries(join(app, 'src')).filter(
			({ entry }) => entry.isDirectory() && entry.name === '__screenshots__'
		);

		for (const { path } of folders) rmSync(join(app, 'src', path), { recursive: true, force: true });
		cpSync(join(unpacked, 'src'), join(app, 'src'), { recursive: true });
		console.log(`Run ${run}'s ${count} screenshots are in place.`);
	} finally {
		rmSync(download, { recursive: true, force: true });
	}

	if (!commit) return;

	git(app, 'add', '--all', '--', SHOTS);

	if (!git(app, 'diff', '--cached', '--name-only', '--', SHOTS).trim()) {
		console.log('They match the committed ones, so there is nothing to commit.');

		return;
	}

	// Naming the paths leaves out whatever else is staged.
	execFileSync('git', ['commit', '--message', 'test(web): draw the story screenshots', '--', SHOTS], {
		cwd: app,
		env: env(),
		stdio: 'inherit'
	});
}
