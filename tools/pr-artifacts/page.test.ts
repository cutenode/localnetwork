import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from './page.ts';
import {
	BUDGETS,
	FUZZ_COVERAGE,
	LIGHTHOUSE,
	LOCALTOOLBOX_COVERAGE,
	REDRAWS,
	RUST_COVERAGE,
	type Run,
	SCREENSHOTS,
	WEB_COVERAGE
} from './plan.ts';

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

// What web-ci.yml's Lighthouse step and locallibrary-ci.yml's budgets step write to the run's summary.
const LIGHTHOUSE_SUMMARY = `## Lighthouse

| Page | Performance | Accessibility | Best practices | SEO |
| --- | ---: | ---: | ---: | ---: |
| / | 97 | 100 | 100 | 100 |
| /djs | 88 | 100 | 96 | 100 |

Failed:

- /djs: categories.performance was 0.88, expected >= 0.9
`;

const BUDGETS_SUMMARY = `| Metric | Base | Head | Growth | Allowance |
| --- | --- | --- | --- | --- |
| check.500 instructions | 1,000,000 | 1,010,000 | +1.0% | 2% |
`;

/** A table's rows as their cells' text, from Markdown or from HTML. */
const rows = {
	markdown: (text: string) =>
		text
			.split('\n')
			.filter((line) => line.startsWith('| ') && !line.startsWith('| ---'))
			.map((line) => line.slice(2, -2).split(' | ')),
	html: (html = '') =>
		[...html.matchAll(/<tr>(.*?)<\/tr>/gs)].map(([, row]) =>
			[...row.matchAll(/<t[hd][^>]*>(.*?)<\/t[hd]>/g)].map(([, cell]) => cell)
		)
};

describe('the run summary pages', () => {
	beforeEach(() => {
		put('lighthouse-summary/lighthouse-summary.md', LIGHTHOUSE_SUMMARY);
		put('budgets-summary/budgets-summary.md', BUDGETS_SUMMARY);
		put('story-screenshot-diffs/src/A.stories.svelte/A-1-actual-storybook.png');
	});

	it("shows the Lighthouse job's scores and failed assertions as its run summary has them", () => {
		const html = page(LIGHTHOUSE, scratch, run);

		expect(rows.html(html)).toEqual(rows.markdown(LIGHTHOUSE_SUMMARY));
		expect(html).toContain('<li>/djs: categories.performance was 0.88, expected &gt;= 0.9</li>');
		expect(html).toContain(
			`<h1>Lighthouse</h1><p>From <a href="${run.html_url}">CI's run</a> on <code>abcdef123</code>.</p><h2>Lighthouse</h2>`
		);
		expect(html).not.toContain('Metric');
	});

	it("shows the budgets job's table as its run summary has it", () => {
		const html = page(BUDGETS, scratch, run);

		expect(rows.html(html)).toEqual(rows.markdown(BUDGETS_SUMMARY));
		expect(html).not.toContain('Performance');
	});

	it("leaves out the story screenshots' artifacts", () => {
		rmSync(join(scratch, 'story-screenshot-diffs'), { recursive: true });
		put('lighthouse-summary/src/B.stories.svelte/B-1-actual-storybook.png');

		expect(page(SCREENSHOTS, scratch, run)).toBeUndefined();
	});

	it('sanitizes the HTML its Markdown turns into', () => {
		put(
			'budgets-summary/budgets-summary.md',
			'<script>alert(1)</script>\n\n<img src=x onerror=alert(2)>\n\n[run](javascript:alert(3)) and [main](https://github.com/cutenode/localnetwork)\n'
		);

		const html = page(BUDGETS, scratch, run) ?? '';

		expect(html).not.toMatch(/<script|onerror|javascript:/);
		expect(html).toContain('<a href="https://github.com/cutenode/localnetwork">main</a>');
	});

	it("shows each app's patch coverage with its total, apart from the other app's", () => {
		put(
			'web-patch-coverage/patch-coverage.md',
			'## Patch coverage: web\n\nAll lines: 99.90% (999 of 1000 lines)\n\n| File | Missing |\n| --- | --- |\n| src/a.ts | 12 |\n'
		);
		put(
			'localtoolbox-patch-coverage/patch-coverage.md',
			'## Patch coverage: localtoolbox\n\nAll lines: 100.00% (5 of 5 lines)\n'
		);

		const web = page(WEB_COVERAGE, scratch, run);

		expect(web).toContain('<h1>Web coverage</h1>');
		expect(web).toContain('All lines: 99.90% (999 of 1000 lines)');
		expect(rows.html(web)).toEqual([
			['File', 'Missing'],
			['src/a.ts', '12']
		]);
		expect(web).not.toContain('localtoolbox');
		expect(page(LOCALTOOLBOX_COVERAGE, scratch, run)).toContain('All lines: 100.00% (5 of 5 lines)');
	});

	it('shows each coverage report from its own artifact, though both name their file coverage.md', () => {
		put('rust-coverage/coverage.md', '| Crate | Lines |\n| --- | --- |\n| loclib | 91% |\n');
		put('fuzz-coverage-report/coverage.md', '| Target | Lines |\n| --- | --- |\n| tags | 40% |\n');
		put('fuzz-coverage-report/html/index.html', '<p>uncovered</p>');

		expect(rows.html(page(RUST_COVERAGE, scratch, run))).toEqual([
			['Crate', 'Lines'],
			['loclib', '91%']
		]);
		expect(rows.html(page(FUZZ_COVERAGE, scratch, run))).toEqual([
			['Target', 'Lines'],
			['tags', '40%']
		]);
	});

	it('is nothing without a summary', () => {
		rmSync(join(scratch, 'budgets-summary'), { recursive: true });
		put('budgets-summary/measurements.json');

		expect(page(BUDGETS, scratch, run)).toBeUndefined();
	});
});
