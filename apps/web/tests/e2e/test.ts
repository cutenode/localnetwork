import { type BrowserContext, expect, type Page, type Request, test as base } from '@playwright/test';

export { expect };

// Chromium and WebKit log every 4xx and 5xx answer as a console error in this form. Firefox logs none.
const failedLoad = /^Failed to load resource: the server responded with a status of (\d{3})\b/;

/**
 * What every document logs as it starts to unload, before the browser asks for the next one. Firefox stops the
 * leaving document's loads right then, so the errors they raise can arrive before the next document's request does.
 */
const unloading = 'e2e: unloading';

/**
 * Firefox's own report of an error, which names no page script as its source: one from its own code (its favicon
 * loader, logging that the local PDS's CSP turned the favicon away), or one from a document it has already left.
 */
const isFirefoxOwn = (text: string, url: string) => text.startsWith('[JavaScript Error:') && !/^https?:/.test(url);

/**
 * Playwright's `test`, failing any test whose pages log a console error or throw one uncaught, in any context it
 * opens (its own `browser.newContext()` ones too). Otherwise a page can break in the console and the test stays green.
 * A test that has the server refuse something on purpose names the statuses with `expectRefusals(400)`; an answer it
 * didn't name fails it, and so does a named one that never came.
 *
 * Errors from a document the page is leaving don't count. Firefox and WebKit fire `load` before the dev server's
 * module imports finish, so a test that moves on cuts them off, and those browsers report the cut-off imports and
 * fetches as errors ("Importing a module script failed", "error loading dynamically imported module").
 */
export const test = base.extend<{ expectRefusals: (...statuses: number[]) => void }>({
	expectRefusals: [
		async ({ browser, browserName, context }, use) => {
			const errors: string[] = [];

			const answered: number[] = [];

			const expected: number[] = [];

			// Each page between starting to leave its document and showing the next, with the request it asked with once
			// that has been seen.
			const leaving = new Map<Page, Request | undefined>();

			const isLeaving = (page: Page | null) => page !== null && leaving.has(page);

			/** The page a request loads a whole document for, or undefined for any other request. */
			const navigating = (request: Request) => {
				if (!request.isNavigationRequest()) return undefined;
				const page = request.frame().page();

				return request.frame() === page.mainFrame() ? page : undefined;
			};

			const track = (page: Page) =>
				page.on('framenavigated', (frame) => frame === page.mainFrame() && leaving.delete(page));

			const watch = (watched: BrowserContext) => {
				watched.pages().forEach(track);
				watched.on('page', track);
				watched.on('request', (request) => {
					const page = navigating(request);

					if (page) leaving.set(page, request);
				});
				// A failed navigation never shows its document. One that a later navigation cut off leaves the later one's
				// in place.
				watched.on('requestfailed', (request) => {
					const page = navigating(request);

					if (page && leaving.get(page) === request) leaving.delete(page);
				});
				watched.on('console', (message) => {
					const page = message.page();

					if (message.text() === unloading && page && !leaving.has(page)) leaving.set(page, undefined);

					if (message.type() !== 'error') return;

					const status = failedLoad.exec(message.text())?.[1];
					const { url, lineNumber } = message.location();

					if (status && status.startsWith('4')) answered.push(Number(status));
					else if (!isLeaving(page) && !isFirefoxOwn(message.text(), url))
						errors.push(`console.error at ${url}:${lineNumber}: ${message.text()}`);
				});

				// Firefox has no console error for a refused or failed answer, so there the answers themselves count.
				if (browserName === 'firefox')
					watched.on('response', (response) => {
						const status = response.status();

						if (status >= 400 && status < 500) answered.push(status);
						else if (status >= 500 && !isLeaving(response.frame().page()))
							errors.push(`${status} answer for ${response.url()}`);
					});

				watched.on('weberror', (webError) => {
					if (!isLeaving(webError.page()))
						errors.push(`uncaught on ${webError.page()?.url()}: ${webError.error().stack}`);
				});

				return watched.addInitScript((text) => addEventListener('beforeunload', () => console.debug(text)), unloading);
			};

			const watchNew = (watched: BrowserContext) => void watch(watched);

			await watch(context);
			browser.on('context', watchNew);
			await use((...statuses) => expected.push(...statuses));
			browser.off('context', watchNew);
			expect(errors, 'errors in the page').toEqual([]);
			const statuses = (all: number[]) => [...new Set(all)].sort((a, b) => a - b);

			expect(statuses(answered), 'refusals (4xx answers) in the page').toEqual(statuses(expected));
		},
		{ auto: true }
	]
});
