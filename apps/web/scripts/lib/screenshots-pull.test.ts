import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { type Gh, pullScreenshots, WORKFLOW } from './screenshots-pull.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

const OLD = 'src/lib/ui/__screenshots__/Old.stories.svelte/Default-storybook.png';

const NEW = 'src/lib/ui/__screenshots__/Button.stories.svelte/Primary-storybook-phone.png';

let app: string;

let drawn: string;

// git with nothing but PATH, so it acts on `cwd`'s repo whatever repo a git hook names (GIT_DIR, GIT_INDEX_FILE), and
// none of this machine's config gets in.
const gitIn = (cwd: string, ...args: string[]) =>
	execFileSync('git', args, { cwd, env: { PATH: process.env.PATH }, encoding: 'utf8' });

const git = (...args: string[]) => gitIn(app, ...args);

const write = (root: string, path: string, content: string | Buffer = PNG) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), content);
};

/** A `gh` that knows one run, of `workflowName`, whose artifact is a tar of what's been written under `drawn`. */
const gh =
	({ workflowName = WORKFLOW, conclusion = 'success' } = {}): Gh =>
	([command, verb, , ...rest]) => {
		if (command === 'run' && verb === 'view')
			return JSON.stringify({ workflowName, conclusion, headSha: git('rev-parse', 'HEAD').trim() });

		const dir = rest[rest.indexOf('--dir') + 1];

		execFileSync('tar', ['-cf', join(dir, 'screenshots.tar'), '-C', drawn, '.']);

		return '';
	};

const pull = (options: { gh?: Gh; commit?: boolean } = {}) =>
	pullScreenshots({ app, run: '42', gh: gh(), commit: true, ...options });

beforeEach(() => {
	app = mkdtempSync(join(tmpdir(), 'screenshots-pull-'));
	drawn = mkdtempSync(join(tmpdir(), 'screenshots-drawn-'));
	git('init', '--quiet');
	// A repo of the test's own: no signing prompt and none of this machine's hooks.
	git('config', 'user.name', 'Test');
	git('config', 'user.email', 'test@example.com');
	git('config', 'commit.gpgsign', 'false');
	git('config', 'core.hooksPath', join(app, '.git', 'no-hooks'));
	write(app, OLD);
	write(app, 'src/lib/ui/Button.svelte', '<button>Go</button>');
	git('add', '--all');
	git('commit', '--quiet', '--message', 'start');
	write(drawn, NEW);
});

afterEach(() => {
	vi.unstubAllEnvs();
	rmSync(app, { recursive: true });
	rmSync(drawn, { recursive: true });
});

describe('pullScreenshots', () => {
	it("replaces every screenshot folder with the run's and commits them alone", () => {
		write(app, 'src/lib/ui/Button.svelte', '<button>Stop</button>');
		git('add', 'src/lib/ui/Button.svelte');

		pull();

		expect(git('log', '-1', '--format=%s')).toBe('test(web): draw the story screenshots\n');
		expect(
			git('show', '--name-status', '--no-renames', '--format=', 'HEAD').split('\n').filter(Boolean).toSorted()
		).toEqual([`A\t${NEW}`, `D\t${OLD}`]);
		expect(git('status', '--porcelain')).toBe('M  src/lib/ui/Button.svelte\n');
	});

	// lefthook's pre-push runs these tests, and from a linked worktree git hands it GIT_DIR for the repo being pushed.
	it('leaves alone the repo a git hook names', () => {
		const hooked = mkdtempSync(join(tmpdir(), 'screenshots-hooked-'));

		onTestFinished(() => rmSync(hooked, { recursive: true }));

		write(hooked, 'README.md', 'hooked');
		gitIn(hooked, 'init', '--quiet', '--initial-branch', 'main');
		// So a commit that strays in here goes through, and the check below names it.
		gitIn(hooked, 'config', 'user.name', 'Hooked');
		gitIn(hooked, 'config', 'user.email', 'hooked@example.com');
		gitIn(hooked, 'config', 'commit.gpgsign', 'false');
		gitIn(hooked, 'add', '--all');
		gitIn(hooked, 'commit', '--quiet', '--message', 'hooked');

		// Its config, its index and its HEAD commit.
		const state = () => [
			readFileSync(join(hooked, '.git/config'), 'utf8'),
			gitIn(hooked, 'ls-files', '--stage'),
			gitIn(hooked, 'rev-parse', 'HEAD')
		];

		const before = state();

		vi.stubEnv('GIT_DIR', join(hooked, '.git'));
		vi.stubEnv('GIT_INDEX_FILE', join(hooked, '.git/index'));
		// What this file's own setup once did to the checkout's repo under a hook: made it bare and set its user.
		git('init', '--quiet');
		git('config', 'user.name', 'Test');
		pull();

		expect(state(), "the hook's repo changed").toEqual(before);
		expect(git('log', '-1', '--format=%s')).toBe('test(web): draw the story screenshots\n');
	});

	it('leaves them uncommitted with commit off', () => {
		pull({ commit: false });

		expect(git('status', '--porcelain', '--untracked-files=all')).toBe(` D ${OLD}\n?? ${NEW}\n`);
	});

	it('commits nothing when the run drew what is committed', () => {
		rmSync(join(drawn, NEW));
		write(drawn, OLD);

		pull();

		expect(git('log', '--format=%s')).toBe('start\n');
	});

	it.each([
		['of another workflow', { workflowName: 'Web CI' }, /is Web CI, not Web story screenshots/],
		['that failed', { conclusion: 'failure' }, /ended failure/],
		["that hasn't finished", { conclusion: '' }, /hasn't finished/]
	])('refuses a run %s and changes nothing', (_, run, message) => {
		expect(() => pull({ gh: gh(run) })).toThrow(message);
		expect(existsSync(join(app, OLD))).toBe(true);
		expect(existsSync(join(app, NEW))).toBe(false);
	});

	it.each([
		['a file outside the screenshot folders', 'src/lib/ui/Button.svelte', '<button>Gone</button>'],
		['a file that only looks like a screenshot', 'src/lib/ui/__screenshots__/Button.stories.svelte/Fake.png', 'text'],
		['a file outside src', 'package.json', '{}']
	])('refuses an artifact holding %s and changes nothing', (_, path, content) => {
		write(drawn, path, content);

		expect(() => pull()).toThrow(`The artifact holds more than screenshots: ${path}`);
		expect(readFileSync(join(app, 'src/lib/ui/Button.svelte'), 'utf8')).toBe('<button>Go</button>');
		expect(existsSync(join(app, OLD))).toBe(true);
	});

	it('refuses an artifact with no screenshots', () => {
		rmSync(join(drawn, 'src/lib/ui/__screenshots__'), { recursive: true });

		expect(() => pull()).toThrow('The artifact holds no screenshots');
		expect(existsSync(join(app, OLD))).toBe(true);
	});

	it('knows the workflow by the name web-screenshots.yml gives it', () => {
		const workflow = readFileSync(
			join(import.meta.dirname, '../../../../.github/workflows/web-screenshots.yml'),
			'utf8'
		);

		expect(workflow).toMatch(new RegExp(`^name: ${WORKFLOW}$`, 'm'));
	});
});
