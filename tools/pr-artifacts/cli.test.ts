import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const CLI = join(import.meta.dirname, 'cli.ts');

let scratch = '';

beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'pr-artifacts-cli-'));
	writeFileSync(join(scratch, 'output'), '');
	writeFileSync(
		join(scratch, 'event.json'),
		JSON.stringify({
			workflow_run: {
				id: 77,
				name: 'CI',
				event: 'pull_request',
				conclusion: 'failure',
				head_sha: 'abcdef1234567890abcdef1234567890abcdef12',
				html_url: 'https://github.com/cutenode/localnetwork/actions/runs/77'
			}
		})
	);
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const cli = (...args: string[]) =>
	spawnSync(process.execPath, [CLI, ...args], {
		encoding: 'utf8',
		env: { ...process.env, GITHUB_EVENT_PATH: join(scratch, 'event.json'), GITHUB_OUTPUT: join(scratch, 'output') }
	});

describe('cli.ts page', () => {
	it("writes each of the run's pages it has artifacts for, and names their folder for the next step", () => {
		const story = join(scratch, 'shots/story-screenshot-diffs/src/A.stories.svelte');

		mkdirSync(story, { recursive: true });
		writeFileSync(join(story, 'A-1-actual-storybook.png'), 'drawn');
		mkdirSync(join(scratch, 'shots/lighthouse-summary'));
		writeFileSync(join(scratch, 'shots/lighthouse-summary/lighthouse-summary.md'), '## Lighthouse\n');

		const { status } = cli('page', join(scratch, 'shots'), join(scratch, 'pages'));

		expect(status).toBe(0);
		expect(readFileSync(join(scratch, 'output'), 'utf8')).toBe(`pages=${join(scratch, 'pages')}\n`);
		expect(readdirSync(join(scratch, 'pages')).toSorted()).toEqual(['Lighthouse.html', 'Story screenshots.html']);
		expect(readFileSync(join(scratch, 'pages/Story screenshots.html'), 'utf8')).toContain(
			'<h2>src/A.stories.svelte/A-1 (storybook)</h2>'
		);
	});

	it('names no file when the artifacts hold no story', () => {
		mkdirSync(join(scratch, 'shots'));

		expect(cli('page', join(scratch, 'shots'), join(scratch, 'pages')).status).toBe(0);
		expect(readFileSync(join(scratch, 'output'), 'utf8')).toBe('');
	});
});

it('prints the share cards that differ between two draws', () => {
	for (const [side, set] of [
		['head', 'set, laid out again'],
		['base', 'set']
	]) {
		mkdirSync(join(scratch, side));
		writeFileSync(join(scratch, side, 'a set.png'), set);
		writeFileSync(join(scratch, side, 'the site.png'), 'site');
	}

	const { status, stdout } = cli('previews', join(scratch, 'head'), join(scratch, 'base'), join(scratch, 'out'));

	expect(status).toBe(0);
	expect(stdout).toBe('a set.png\n');
});

it('prints its usage for anything else', () => {
	const { status, stderr } = cli('publish');

	expect(status).toBe(1);
	expect(stderr).toContain(
		'usage: cli.ts plan | page <dir> <out> | redraws <app> <out> | previews <head> <base> <out>'
	);
});
