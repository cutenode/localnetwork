// test.ts's check for errors in the page, against pages of its own: what it lets through and what still fails a test.
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from './test.ts';

const pages = new Map([
	// Starts an import and a fetch the server never answers once the page has loaded, as the dev server's slower
	// module imports run on past `load`.
	[
		'/loading',
		{ html: `<script type="module">addEventListener('load', () => { import('/held.js'); fetch('/held'); });</script>` }
	],
	['/done', { html: '<p>Done</p>' }],
	['/throws', { html: `<script>throw new Error('thrown')</script>` }],
	['/logs', { html: `<script>console.error('logged')</script>` }],
	// Firefox asks for /favicon.ico, which this CSP turns away.
	['/no-favicon', { html: '<p>No favicon</p>', csp: 'img-src https: data:' }]
]);

const server = createServer((request, response) => {
	const page = pages.get(request.url ?? '');

	// Held: answered by nothing until the server closes.
	if (request.url?.startsWith('/held')) return;

	if (!page) return void response.writeHead(404).end();

	response
		.writeHead(200, { 'content-type': 'text/html', ...(page.csp && { 'content-security-policy': page.csp }) })
		.end(`<!doctype html><html lang="en"><title>Page</title>${page.html}</html>`);
});

let origin = '';

test.beforeAll(async () => {
	await once(server.listen(0, '127.0.0.1'), 'listening');
	// SAFETY: a server listening on a TCP port reports an AddressInfo.
	const { port } = server.address() as AddressInfo;
	origin = `http://127.0.0.1:${port}`;
});

test.afterAll(() => {
	server.closeAllConnections();
	server.close();
});

test('leaving a page while it loads fails nothing', async ({ page }) => {
	await page.goto(`${origin}/loading`);
	// The same page again too: its last load is cut off just the same.
	await page.goto(`${origin}/loading`);
	await page.goto(`${origin}/done`);
	await expect(page.getByText('Done')).toBeVisible();
});

test("Firefox's favicon loader turned away by a page's CSP fails nothing", async ({ page, browserName }) => {
	test.skip(browserName !== 'firefox', "Only Firefox's own code logs it");
	const logged = page.context().waitForEvent('console', (message) => message.location().url.startsWith('resource://'));
	await page.goto(`${origin}/no-favicon`);
	await logged;
});

for (const path of ['/throws', '/logs']) {
	test(`a page that ${path.slice(1)} an error fails`, async ({ page }) => {
		test.fail();
		await page.goto(`${origin}${path}`);
	});

	test(`a page that ${path.slice(1)} an error after leaving another fails`, async ({ page }) => {
		test.fail();
		await page.goto(`${origin}/loading`);
		await page.goto(`${origin}${path}`);
	});
}
