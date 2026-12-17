import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from './page.ts';
import { REDRAWS, type Run, SCREENSHOTS } from './plan.ts';

const run: Run = {
	id: 77,
	name: 'CI',
	event: 'pull_request',
	conclusion: 'failure',
	head_sha: 'abcdef1234567890abcdef1234567890abcdef12',
	html_url: 'https://github.com/cutenode/localnetwork/actions/runs/77'
};

let scratch = '';

beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'pr-artifacts-'));
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

const put = (path: string, text = path) => {
	mkdirSync(dirname(join(scratch, path)), { recursive: true });
	writeFileSync(join(scratch, path), text);
};

const uri = (text: string) => `data:image/png;base64,${Buffer.from(text).toString('base64')}`;

/** The page's story headings and image captions, in order. */
const outline = (html = '') =>
	[...html.matchAll(/<h2>(.*?)<\/h2>|<figcaption>(.*?)<\/figcaption>/g)].map(([, h, f]) => h ?? f);

describe('the story screenshots page', () => {
	it("shows each failing story's saved, drawn and difference images side by side, from every shard", () => {
		const story = 'story-screenshot-diffs-1/src/routes/djs/page.stories.svelte/Find-DJs-1';

		for (const role of ['diff', 'actual', 'expected']) put(`${story}-${role}-storybook-phone.png`);
		put('story-screenshot-diffs-2/src/lib/New.stories.svelte/Fresh-1-reference-storybook.png');
		put('story-screenshot-diffs-2/notes.txt');

		const html = page(SCREENSHOTS, scratch, run);

		expect(outline(html)).toEqual([
			'src/lib/New.stories.svelte/Fresh-1 (storybook)',
			'Drawn',
			'src/routes/djs/page.stories.svelte/Find-DJs-1 (storybook-phone)',
			'Saved',
			'Drawn',
			'Difference'
		]);
		expect(html).toContain('<p>has no saved screenshot</p>');
		expect(html).toContain('<p>doesn&apos;t match its saved screenshot</p>');
		expect(html).toContain(uri(`${story}-actual-storybook-phone.png`));
		expect(html).toContain('2 stories didn');
		expect(html).toContain('<code>abcdef123</code>');
		expect(html).not.toContain('<script');
	});

	it('escapes every name and link from the run', () => {
		put('story-screenshot-diffs/src/<img src=x onerror=alert(1)>&"-1-actual-storybook.png');

		const html = page(SCREENSHOTS, scratch, { ...run, html_url: 'https://example.com/"><b>run' });

		expect(html).not.toContain('<img src=x');
		expect(html).not.toContain('"><b>');
		expect(html).toContain('<h2>src/&lt;img src=x onerror=alert(1)&gt;&amp;&quot;-1 (storybook)</h2>');
		expect(html).toContain('1 story didn');
	});

	it('lists the stories past its budget without their images', () => {
		put('story-screenshot-diffs/src/A.stories.svelte/A-1-actual-storybook.png', 'a'.repeat(30));
		put('story-screenshot-diffs/src/B.stories.svelte/B-1-actual-storybook.png', 'b'.repeat(30));

		const html = page(SCREENSHOTS, scratch, run, 70);

		expect(html).toContain(uri('a'.repeat(30)));
		expect(html).not.toContain(uri('b'.repeat(30)));
		expect(html).toContain('Too big to show here');
	});

	it('is nothing when no story failed', () => {
		put('story-screenshot-diffs/readme.md');

		expect(page(SCREENSHOTS, scratch, run)).toBeUndefined();
	});
});

describe('the story redraws page', () => {
	it("shows each changed story's saved and drawn screenshots, and the ones that came or went", () => {
		const shot = (name: string) => `src/lib/__screenshots__/X.stories.svelte/${name}-1-storybook.png`;

		put(`story-redraws/before/${shot('Changed')}`);
		put(`story-redraws/after/${shot('Changed')}`);
		put(`story-redraws/before/${shot('Gone')}`);
		put(`story-redraws/after/${shot('New')}`);
		put('story-redraws/list.txt');

		const html = page(REDRAWS, scratch, { ...run, name: 'Web story screenshots' });

		expect(outline(html)).toEqual([
			'src/lib/X.stories.svelte/Changed-1-storybook',
			'Before',
			'After',
			'src/lib/X.stories.svelte/Gone-1-storybook',
			'Before',
			'src/lib/X.stories.svelte/New-1-storybook',
			'After'
		]);
		expect(html).toContain('Changed-1-storybook</h2><p>changed</p>');
		expect(html).toContain('Gone-1-storybook</h2><p>is gone</p>');
		expect(html).toContain('New-1-storybook</h2><p>is new</p>');
		expect(html).toContain(uri(`story-redraws/after/${shot('Changed')}`));
		expect(html).toContain('screenshots:pull 77</code>');
	});
});
