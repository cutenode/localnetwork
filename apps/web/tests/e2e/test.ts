import { type BrowserContext, expect, test as base } from '@playwright/test';

export { expect };

// Chromium and WebKit log every 4xx and 5xx answer as a console error in this form.
const failedLoad = /^Failed to load resource: the server responded with a status of (\d{3})\b/;

/**
 * Playwright's `test`, failing any test whose pages log a console error or throw one uncaught, in any context it
 * opens (its own `browser.newContext()` ones too). Otherwise a page can break in the console and the test stays green.
 * A test that has the server refuse something on purpose names the statuses with `expectRefusals(400)`; an answer it
 * didn't name fails it, and so does a named one that never came.
 */
export const test = base.extend<{ expectRefusals: (...statuses: number[]) => void }>({
	expectRefusals: [
		async ({ browser, context }, use) => {
			const errors: string[] = [];

			const answered: number[] = [];

			const expected: number[] = [];

			const watch = (watched: BrowserContext) => {
				watched.on('console', (message) => {
					if (message.type() !== 'error') return;

					const status = failedLoad.exec(message.text())?.[1];
					const { url, lineNumber } = message.location();

					if (status && status.startsWith('4')) answered.push(Number(status));
					else errors.push(`console.error at ${url}:${lineNumber}: ${message.text()}`);
				});
				watched.on('weberror', (webError) =>
					errors.push(`uncaught on ${webError.page()?.url()}: ${webError.error().stack}`)
				);
			};

			watch(context);
			browser.on('context', watch);
			await use((...statuses) => expected.push(...statuses));
			browser.off('context', watch);
			expect(errors, 'errors in the page').toEqual([]);
			const statuses = (all: number[]) => [...new Set(all)].sort((a, b) => a - b);

			expect(statuses(answered), 'refusals (4xx answers) in the page').toEqual(statuses(expected));
		},
		{ auto: true }
	]
});
