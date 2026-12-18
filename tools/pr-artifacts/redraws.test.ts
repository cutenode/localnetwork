import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from './page.ts';
import { REDRAWS, type Run } from './plan.ts';
import { collect } from './redraws.ts';

const run: Run = {
	id: 88,
	name: 'Web story screenshots',
	event: 'workflow_dispatch',
	conclusion: 'success',
	head_sha: 'abcdef1234567890abcdef1234567890abcdef12',
	html_url: 'https://github.com/cutenode/localnetwork/actions/runs/88'
};

const SHOTS = 'src/lib/__screenshots__/X.stories.svelte';

let scratch = '';

let app = '';

let out = '';

const draw = (name: string, text: string) => {
	mkdirSync(join(app, SHOTS), { recursive: true });
	writeFileSync(join(app, SHOTS, `${name}-1-storybook.png`), text);
};

beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'pr-artifacts-'));
	app = join(scratch, 'repo/apps/web');
	out = join(scratch, 'out/story-redraws');

	for (const name of ['One', 'Two', 'Three']) draw(name, `${name} saved`);
	writeFileSync(join(app, 'page.svelte'), 'saved');

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
			cwd: join(scratch, 'repo')
		});

	git('init', '--quiet');
	git('add', '.');
	git('commit', '--quiet', '-m', 'saved');
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

describe('collect', () => {
	it('keeps exactly the two stories a redraw changed, and the page shows those two', () => {
		rmSync(join(app, 'src/lib/__screenshots__'), { recursive: true });
		draw('One', 'One drawn');
		draw('Two', 'Two drawn');
		draw('Three', 'Three saved');
		writeFileSync(join(app, 'page.svelte'), 'changed, but not a screenshot');

		const changed = collect(app, out);

		expect(changed).toEqual([`${SHOTS}/One-1-storybook.png`, `${SHOTS}/Two-1-storybook.png`]);
		expect(readFileSync(join(out, 'before', SHOTS, 'One-1-storybook.png'), 'utf8')).toBe('One saved');
		expect(readFileSync(join(out, 'after', SHOTS, 'Two-1-storybook.png'), 'utf8')).toBe('Two drawn');

		const html = page(REDRAWS, resolve(out, '..'), run) ?? '';

		expect([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(([, title]) => title)).toEqual([
			'src/lib/X.stories.svelte/One-1-storybook',
			'src/lib/X.stories.svelte/Two-1-storybook'
		]);
	});

	it('keeps a story that went with only its before, and a new one with only its after', () => {
		rmSync(join(app, SHOTS, 'One-1-storybook.png'));
		draw('Four', 'Four drawn');

		expect(collect(app, out)).toEqual([`${SHOTS}/Four-1-storybook.png`, `${SHOTS}/One-1-storybook.png`]);
		expect(readFileSync(join(out, 'before', SHOTS, 'One-1-storybook.png'), 'utf8')).toBe('One saved');
		expect(existsSync(join(out, 'after', SHOTS, 'One-1-storybook.png'))).toBe(false);
		expect(readFileSync(join(out, 'after', SHOTS, 'Four-1-storybook.png'), 'utf8')).toBe('Four drawn');
		expect(existsSync(join(out, 'before', SHOTS, 'Four-1-storybook.png'))).toBe(false);
	});

	it('writes nothing when every story drew the same', () => {
		draw('One', 'One saved');

		expect(collect(app, out)).toEqual([]);
		expect(existsSync(out)).toBe(false);
	});
});
