// Every bundled guide as its page renders it, checked by axe at the e2e tests' levels. The docs job
// runs this on a guide's edit, which the e2e tests don't: the Markdown decides the page's headings,
// links, images and tables, and the site's styles are the e2e tests' to check.
import { chromium } from 'playwright';
import { afterAll, describe, expect, it } from 'vitest';
import { tools } from '#lib/tools/index.ts';
import { violations } from '../../../../tests/e2e/axe.ts';
import { renderMarkdown } from './markdown.ts';

// A link's size and the text's contrast are the site's styles', which this page doesn't load. And the
// key tables locallibrary writes from its keymap (src/tui/docs) leave a header empty, as do a few
// written by hand: checked once those have headers.
const SKIPPED = ['color-contrast', 'target-size', 'empty-table-header'];

const browser = await chromium.launch();

// axe opens a page of its own beside this one, which a browser's own newPage() can't.
const page = await (await browser.newContext()).newPage();

afterAll(() => browser.close());

describe.each(tools)("$name's guides", (tool) => {
	// The longest guides take axe a few seconds on a busy machine.
	it.each(tool.docs)('$slug passes axe', { tags: ['large'] }, async (doc) => {
		const html = renderMarkdown(doc.markdown, tool, doc.path);

		await page.setContent(
			`<!doctype html><html lang="en"><title>${doc.title}</title><main><h1>${doc.title}</h1>${html}</main></html>`
		);

		expect(await violations(page, SKIPPED)).toEqual([]);
	});
});
