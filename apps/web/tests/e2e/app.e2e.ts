import { AtUri } from '@atproto/syntax';
import type { BrowserContext, Page, Route } from '@playwright/test';
import headline from '../../src/lib/headline.json' with { type: 'json' };
import { z } from 'zod';
import { APP_PORT, PDS_PORT } from '../ports.ts';
import { signIn } from '../sign-in.ts';
import { expectAccessible } from './axe.ts';
import { expect, test } from './test.ts';

const PDS = `http://localhost:${PDS_PORT}`;

/** A page's data as SvelteKit sends it: each node flattened into an array, its values given as indexes into that. */
const pageData = z.object({ nodes: z.array(z.object({ data: z.array(z.unknown()) })) });

const flagsAt = z.object({ parityCanary: z.number() });

/**
 * WebKit on Linux won't keep a `Secure` cookie from plain-HTTP localhost, where the other browsers
 * (and WebKit on macOS) will, and the local PDS's sign-in form reads its CSRF token from one. So in
 * WebKit each Secure cookie the PDS sets is stored again without the flag, which protects nothing
 * on loopback anyway. A test that opens a context of its own has to call this for it too.
 */
function keepPdsCookies(context: BrowserContext) {
	if (context.browser()?.browserType().name() !== 'webkit') return;

	context.on('response', async (response) => {
		if (!response.url().startsWith(`${PDS}/`)) return;

		for (const line of (await response.headerValue('set-cookie'))?.split('\n') ?? []) {
			const [pair, ...attributes] = line.split(';');

			if (!attributes.some((attribute) => attribute.trim().toLowerCase() === 'secure')) continue;

			const separator = pair.indexOf('=');
			const cookie = { name: pair.slice(0, separator).trim(), value: pair.slice(separator + 1).trim() };
			await context.addCookies([{ ...cookie, url: PDS }]);
		}
	});
}

test.beforeEach(({ context }) => keepPdsCookies(context));

/**
 * The page has hydrated. WebKit fires `load` without waiting for the app's module imports, so on the dev server a
 * click can reach a form no script has taken over, and leaving the page cancels those imports, after which SvelteKit's
 * fallback sends the browser back to it.
 */
const hydrated = (page: Page) => expect(page.locator('html')).toHaveAttribute('data-hydrated', '');

/** The entry in a ResponsiveTable that mentions `text`: its row in a table on a desktop, its card on a phone. */
const entry = (page: Page, text: string) =>
	page.getByRole('row').or(page.getByRole('listitem')).filter({ hasText: text });

/** Opens a page's filters, which a phone folds under a "Change" summary and a wider screen always shows. */
async function unfoldFilters(page: Page) {
	const change = page.getByText('Change', { exact: true });

	if (await change.isVisible()) await change.click();
}

/**
 * Signs out from the header's account menu (the site menu on a phone) and waits for the redirect home: /logout
 * records the audit entry and revokes the OAuth session first, and a sign-in started before it finishes would find
 * the old session.
 */
async function signOut(page: Page) {
	await page.goto('/dashboard');
	await hydrated(page);
	await page
		.getByRole('banner')
		.getByRole('button', { name: /^(Account|Menu)\b/ })
		.filter({ visible: true })
		.click();
	await page.getByRole('button', { name: 'Sign out' }).click();
	await page.waitForURL((url) => url.pathname === '/');
}

/**
 * Opens `path` with its scripts held back and runs `act` on the server-rendered page, as someone on a slow
 * connection can, then lets the page hydrate.
 */
async function beforeHydration(page: Page, path: string, act: () => Promise<void>) {
	const { promise: released, resolve: release } = Promise.withResolvers<void>();

	const holdScripts = async (route: Route) => {
		if (route.request().resourceType() === 'script') await released;
		await route.fallback();
	};

	await page.route('**/*', holdScripts);
	// Not `load`: WebKit holds that for the scripts, which come after `act`.
	await page.goto(path, { waitUntil: 'domcontentloaded' });
	await act();
	release();
	await hydrated(page);
	await page.unroute('**/*', holdScripts);
}

test.describe('public pages', () => {
	test('home page lists seeded DJs and links to search', async ({ page }) => {
		await page.goto('/');
		await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName(
			`${headline.verbs[0]} your ${headline.nouns[0]}.`
		);
		await expect(page.getByRole('heading', { name: 'New on the directory' })).toBeVisible();
		await expectAccessible(page);
		// Narrower than the desktop layout, the header's links fold into a menu, so open it the way a
		// person on a phone would. Its button only responds once the page has hydrated.
		const menu = page.getByRole('button', { name: 'Menu' });

		if (await menu.isVisible()) {
			await hydrated(page);
			await menu.click();
		}

		await page.getByRole('link', { name: 'Find DJs' }).first().click();
		await expect(page).toHaveURL(/\/djs$/);
		await expect(page.getByRole('heading', { name: 'Find DJs' })).toBeVisible();
		await expectAccessible(page);
	});

	test('directory filters by genre family and opens a profile', async ({ page }) => {
		await page.goto('/djs?genres=house');
		await expect(page.getByRole('link', { name: 'Halflight' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Pirate Signal' })).toHaveCount(0);
		await expectAccessible(page);
		await page.getByRole('link', { name: 'Halflight' }).click();
		await expect(page).toHaveURL(/\/@halflight\.test$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Halflight' })).toBeVisible();
		// A listed DJ who takes inquiries, so a visitor is asked to sign in to book them.
		await expect(page.getByRole('link', { name: 'Sign in to book' })).toHaveAttribute(
			'href',
			'/login?next=%2F%40halflight.test'
		);
		await expectAccessible(page);
	});

	test('directory filters opened before the page hydrates stay open', async ({ page }) => {
		await beforeHydration(page, '/djs', async () => {
			// A phone folds the whole panel away first.
			const panel = page.locator('summary', { hasText: /^\s*Filters/ });

			if (await panel.isVisible()) await panel.click();
			await page.locator('summary', { hasText: 'More filters' }).click();
		});
		await expect(page.getByRole('group', { name: 'Format' })).toBeVisible();
	});

	test('directory filters set before the page hydrates stay set', async ({ page }) => {
		const search = page.getByLabel('Search');
		const chip = page.getByRole('group', { name: 'Fee tier' }).getByRole('checkbox').first();
		const sort = page.getByLabel('Sort by');

		await beforeHydration(page, '/djs', async () => {
			const panel = page.locator('summary', { hasText: /^\s*Filters/ });

			if (await panel.isVisible()) await panel.click();
			await search.fill('techno');
			await chip.locator('xpath=..').click();
			await sort.selectOption('name');
		});
		await expect(search).toHaveValue('techno');
		await expect(chip).toBeChecked();
		await expect(sort).toHaveValue('name');

		// Kept filters apply, and the form follows the page when they're cleared.
		await page.getByRole('button', { name: 'Apply' }).click();
		await expect(page).toHaveURL(/[?&]q=techno(&|$)/);
		await page.getByRole('link', { name: 'Clear filters' }).first().click();
		await expect(page).toHaveURL(/\/djs$/);
		await expect(search).toHaveValue('');
		await expect(chip).not.toBeChecked();
	});

	test('a profile shows how the DJ plays, and its press kit prints', async ({ page }) => {
		await page.goto('/projects/neon-tide');
		await expect(page.getByRole('heading', { name: 'How they play' })).toBeVisible();
		await expect(page.getByText('126–134')).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Recent sets' })).toBeVisible();
		await expectAccessible(page);

		// A DJ's press kits are a tab on their profile, which their old list address opens.
		await page.goto('/@neon.test/press-kits');
		await expect(page).toHaveURL('/@neon.test?tab=press-kits');
		await page
			.getByRole('tabpanel', { name: 'Press kits' })
			.getByRole('link', { name: /^Clubs/ })
			.click();
		await expect(page).toHaveURL(/\/@neon\.test\/press-kits\/[^/]+$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Neon' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Sound' })).toBeVisible();
		await expect(page.getByRole('button', { name: 'Print or save as PDF' })).toBeVisible();
		await expectAccessible(page);
	});

	test('matcher ranks local DJs with reasons', async ({ page }) => {
		await page.goto(
			'/match?go=1&place=Berlin&lat=52.52&lng=13.405&radius=50&genres=techno&budget=established&setType=peak'
		);
		const first = page.locator('ol > li').first();
		await expect(first.getByRole('link', { name: 'Neon', exact: true })).toBeVisible();
		await expect(first).toContainText('Plays techno');
		await expectAccessible(page);
	});

	test('lists upcoming shows everywhere or near a city, and remembers the city', async ({ page }) => {
		await page.goto('/shows');
		await expect(page.getByText('Tidal Hours', { exact: true })).toBeVisible();
		await expect(page.getByText('Neon Tide all night long')).toBeVisible();
		await expectAccessible(page);

		await page.goto('/shows?place=Berlin&lat=52.52&lng=13.405&radius=25');
		await expect(page.getByText('Tidal Hours', { exact: true })).toBeVisible();
		await expect(page.getByText('Neon Tide all night long')).toHaveCount(0);
		await page.goto('/shows');
		await expect(page.getByRole('heading', { name: 'Within 25 km of Berlin' })).toBeVisible();
		await expectAccessible(page);
		await hydrated(page);
		await unfoldFilters(page);
		await page.getByRole('link', { name: 'Forget this city' }).click();
		await expect(page.getByRole('heading', { name: 'Everywhere' })).toBeVisible();
	});

	test('the charts rank tracks several DJs played, and an artist page lists who played them', async ({ page }) => {
		const tracks = page.getByRole('region', { name: 'Tracks' });

		// The demo sets reach the directory in a backfill after the app first syncs it, so this waits for them.
		await expect(async () => {
			await page.goto('/charts');
			await expect(tracks.getByRole('listitem').first()).toBeVisible({ timeout: 2_000 });
		}).toPass({ timeout: 60_000 });

		await expect(tracks).toContainText('Signal Path');
		// Played by two DJs, one short of charting.
		await expect(tracks).not.toContainText('Static Bloom');
		await expectAccessible(page);

		await unfoldFilters(page);
		await page.getByLabel('Where').selectOption('London, GB');
		await page.getByRole('button', { name: 'Show charts' }).click();
		await expect(page).toHaveURL(/place=London/);
		await expect(page.getByText('Nothing charted yet')).toBeVisible();
		await expectAccessible(page);

		await page.goto('/charts');
		await hydrated(page);
		await page.getByRole('region', { name: 'Artists' }).getByRole('link', { name: 'Mira Okonkwo' }).click();
		await expect(page).toHaveURL(/\/artists\/7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Mira Okonkwo' })).toBeVisible();
		const plays = page.getByRole('list', { name: 'Plays of Signal Path' });
		await expect(plays.getByRole('listitem').first()).toContainText('@neon.test');
		await expect(plays.getByRole('link', { name: '@pirate.test' }).first()).toHaveAttribute('href', '/@pirate.test');
		await expectAccessible(page);

		await page.goto('/artists?q=okon');
		await expect(page.getByRole('link', { name: 'Mira Okonkwo', exact: true })).toBeVisible();
		await expectAccessible(page);
	});

	test('each tool shows itself at work, a capture per hot cue, with its guides a step away', async ({ page }) => {
		const loaded = (name: string | RegExp) =>
			expect
				.poll(() =>
					page.getByRole('img', { name }).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)
				)
				.toBeGreaterThan(0);

		await page.goto('/tools');
		await hydrated(page);
		// locallibrary's hot cues open on the first, and a number picks another with nothing focused.
		await loaded(/^locallibrary playing a track/);
		await page.keyboard.press('4');
		await expect(page.getByRole('tab', { name: 'D Check' })).toHaveAttribute('aria-selected', 'true');
		// localtoolbox's menu opens on its first tool, and its marks show apart.
		await loaded(/^localtoolbox turning a SoundCloud playlist/);
		await loaded(/^A SoundCloud playlist with localtoolbox's marks/);
		await page.getByRole('tab', { name: /^Manager/ }).click();
		await loaded(/^localtoolbox's manager/);
		await expectAccessible(page);
		await page.getByRole('link', { name: 'Install locallibrary' }).click();
		await expect(page).toHaveURL(/\/tools\/locallibrary#install$/);
		await hydrated(page);

		const panel = page.getByRole('tabpanel');
		// A web font arriving after this would rewrap the text, and that isn't a cue moving the page.
		await page.evaluate(() => document.fonts.ready.then(() => undefined));
		const height = await panel.evaluate((element) => element.getBoundingClientRect().height);
		await expect(page.getByRole('tab', { name: 'A Play' })).toHaveAttribute('aria-selected', 'true');
		await page.getByRole('tab', { name: 'D Check' }).click();
		await expect(panel.getByRole('heading', { name: 'Check' })).toBeVisible();
		await loaded(/^locallibrary check on a drive/);
		await page.keyboard.press('End');
		await expect(page.getByRole('tab', { name: 'G Report' })).toBeFocused();
		// Every cue's box is laid out from the start, so picking another moves nothing on the page.
		expect(await panel.evaluate((element) => element.getBoundingClientRect().height)).toBe(height);
		await expectAccessible(page);

		const guides = page.getByRole('button', { name: /^Guides/ });

		if (await guides.isVisible()) await guides.click();
		await page
			.getByRole('navigation', { name: 'Guides' })
			.getByRole('link', { name: 'Installing locallibrary', exact: true })
			.click();
		await expect(page.getByRole('heading', { level: 1, name: 'Installing locallibrary' })).toBeVisible();
		await expect(
			page.getByRole('navigation', { name: 'More guides' }).getByRole('link', { name: /^Previous/ })
		).toHaveAttribute('href', '/tools/locallibrary/docs/readme');
		await expectAccessible(page);
	});

	test('the hot cues jump without moving when motion is reduced', async ({ page }) => {
		await page.emulateMedia({ reducedMotion: 'reduce' });
		await page.goto('/tools/localtoolbox');
		await hydrated(page);
		await expect(page.getByTestId('playhead')).toHaveCSS('transition-property', 'none');
	});

	test("a person's profile opens each section as a tab, by link too, with scripts or without", async ({
		page,
		browser
	}) => {
		await page.goto('/@neon.test');
		await hydrated(page);
		await page.getByRole('tab', { name: 'Sets' }).click();
		await expect(page).toHaveURL('/@neon.test?tab=sets');
		await expect(page.getByRole('tabpanel', { name: 'Sets' }).getByText('Tidal Hours', { exact: true })).toBeVisible();
		// Safari doesn't focus a link it clicks.
		await page.getByRole('tab', { name: 'Sets' }).focus();
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL('/@neon.test?tab=how-they-play');
		await expect(page.getByRole('tab', { name: 'How they play' })).toBeFocused();
		await expectAccessible(page);

		const noScripts = await browser.newContext({ javaScriptEnabled: false, baseURL: new URL(page.url()).origin });
		const plain = await noScripts.newPage();
		await plain.goto('/@neon.test?tab=sets');
		await expect(plain.getByRole('tabpanel', { name: 'Sets' }).getByText('Tidal Hours', { exact: true })).toBeVisible();
		await noScripts.close();
	});

	test("a profile's sets link their artists to who played them", async ({ page }) => {
		// The sets render with the page once the server has them cached (otherwise they stream in after it
		// hydrates), and a tracklist opened before the page hydrates stays open.
		await page.request.get('/projects/neon-tide');
		await beforeHydration(page, '/projects/neon-tide', () =>
			page.locator('summary', { hasText: 'Tracklist' }).first().click()
		);
		const artist = page.getByRole('link', { name: 'Kestrel Unit' }).first();
		await expect(artist).toBeVisible();
		await artist.click();
		await expect(page).toHaveURL(/\/artists\/name\/Kestrel%20Unit$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Kestrel Unit' })).toBeVisible();
		await expectAccessible(page);
	});

	test("link previews get every public page's title and address without running scripts", async ({ request }) => {
		// What an unfurler reads: the HTML as served, before any script runs.
		const head = async (path: string) => {
			const response = await request.get(path);
			expect(response.status(), path).toBe(200);
			const html = (await response.text()).split('</head>')[0];

			const property = (name: string) =>
				html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1];

			return {
				titles: html.match(/<title>/g)?.length ?? 0,
				canonical: html.match(/<link rel="canonical" href="([^"]*)"/)?.[1],
				robots: response.headers()['x-robots-tag'],
				jsonLd: [...html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(([, json]) => json),
				property
			};
		};

		for (const path of [
			'/',
			'/about',
			'/for',
			'/for/djs',
			'/for/promoters',
			'/privacy',
			'/match',
			'/djs',
			'/shows',
			'/artists',
			'/charts',
			'/tools',
			'/tools/locallibrary',
			'/tools/locallibrary/docs/readme',
			'/projects/neon-tide',
			'/@neon.test'
		]) {
			const page = await head(path);
			expect(page.titles, path).toBe(1);
			expect(page.property('og:title'), path).toBeTruthy();
			expect(page.property('description'), path).toBeTruthy();
			expect(page.property('og:url'), path).toBe(page.canonical);
			expect(new URL(page.canonical ?? '').pathname, path).toBe(path);
			expect(page.robots, path).toBeUndefined();
		}

		// A performer's picture is their card, drawn on the server, which crawlers fetch as a PNG.
		const performer = await head('/projects/neon-tide');
		const card = await request.get(new URL(performer.property('og:image') ?? '').pathname);
		expect(card.status()).toBe(200);
		expect(card.headers()['content-type']).toBe('image/png');
		expect(performer.property('og:image:width')).toBe('1200');
		expect(performer.property('twitter:card')).toBe('summary_large_image');

		// Search engines read who a performer's page is about from its structured data, in the HTML as served.
		expect(performer.jsonLd).toHaveLength(1);
		expect(JSON.parse(performer.jsonLd[0] ?? '')).toMatchObject({
			'@context': 'https://schema.org',
			'@type': 'ProfilePage',
			mainEntity: { '@type': 'MusicGroup', name: 'Neon Tide' }
		});

		// The artist's name reaches the head, not a placeholder written before the plays were counted. The demo sets
		// reach the directory in a backfill after the app first syncs it, so this waits for them.
		await expect(async () => {
			expect((await head('/artists/7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72')).property('og:title')).toBe('Mira Okonkwo');
		}).toPass({ timeout: 60_000 });

		// The records behind a page, as at-tags, by DID so a handle change doesn't break them.
		const record = new AtUri(performer.property('at:canonical') ?? '');
		expect(record.host).toMatch(/^did:/);
		expect(record.collection).toBe('computer.localnetwork.project');
		expect((await head('/@neon.test')).property('at:canonical')).toMatch(
			/^at:\/\/did:[^/]+\/computer\.localnetwork\.profile\/self$/
		);

		expect((await request.get('/login')).headers()['x-robots-tag']).toBe('noindex');
	});

	test('staff pages and the dashboard require sign-in', async ({ page, request }) => {
		await page.goto('/admin');
		await expect(page).toHaveURL(/\/login\?next=%2Fadmin/);
		await expectAccessible(page);
		await page.goto('/dashboard/bookings?tab=open');
		await expect(page).toHaveURL(/\/login\?next=%2Fdashboard%2Fbookings%3Ftab%3Dopen$/);

		// Routes match the decoded path, so an encoded one is the same page and needs sign-in too. Sent
		// without a browser: WebKit decodes `%64` to `d` before it sends the request.
		for (const [path, next] of [
			['/%64ashboard/bookings', '%2F%2564ashboard%2Fbookings'],
			['/%61dmin', '%2F%2561dmin']
		]) {
			const response = await request.get(path, { maxRedirects: 0 });
			expect(response.status()).toBe(303);
			expect(response.headers().location).toBe(`/login?next=${next}`);
		}
	});

	test('serves OAuth client metadata and the DID document', async ({ request }) => {
		const metadata = await request.get('/oauth-client-metadata.json');
		const { scope } = await metadata.json();
		expect(scope).toContain('include:computer.localnetwork.permissions');
		// Asked for only when someone first sends a bug report, but the PDS refuses any scope not listed here.
		expect(scope).toContain('repo:app.userinput.discussion?action=create');
		const did = await (await request.get('/.well-known/did.json')).json();
		expect(did).toEqual({ '@context': ['https://www.w3.org/ns/did/v1'], id: `did:web:localhost%3A${APP_PORT}` });
	});
});

test.describe('signed in', () => {
	test('makes an account at a host and comes back signed in to follow', async ({ page }, testInfo) => {
		// A handle of its own for each run and browser: the PDS takes 3 to 18 letters, numbers or hyphens.
		const handle = `new${testInfo.project.name.slice(0, 6)}${Date.now().toString(36).slice(-5)}`;
		await page.goto(`/login?next=${encodeURIComponent('/projects/neon-tide#follow')}`);
		await expect(page.getByText('Sign in with your Atmosphere account to follow Neon Tide.')).toBeVisible();
		await expectAccessible(page);
		await hydrated(page);
		await page.getByRole('link', { name: 'Make an account' }).click();
		await expect(page.getByRole('heading', { name: 'Where should it live?' })).toBeVisible();
		await expectAccessible(page);

		// The dev network's own PDS comes first, and sign-up there is its OAuth page with prompt=create.
		await page.getByRole('button', { name: /^This dev network/ }).click();
		await page.locator('input[name="handle"]').fill(handle);
		await page.getByRole('button', { name: 'Next' }).click();
		await page.locator('input[type="email"]').fill(`${handle}@example.test`);
		await page.locator('input[type="password"]').fill(`${handle}-pass`);
		await page.getByRole('button', { name: 'Sign up' }).click();
		await page.getByRole('button', { name: 'Authorize' }).click();

		await page.waitForURL((url) => url.port === String(APP_PORT) && url.pathname === '/projects/neon-tide');
		await expect(page.getByRole('button', { name: /^Follow/ })).toBeVisible();
	});

	test('a DJ proposes a change and an admin approves it', async ({ page }, testInfo) => {
		// Every project runs against the same network, so each proposes a tagline of its own: the same
		// one again would be no change at all.
		const tagline = `Disco and boogie for sunny afternoons (${testInfo.project.name})`;
		await signIn(page, 'neon.test', 'neon-pass', '/dashboard/projects/saffron-social/profile');
		await expectAccessible(page);
		await page.locator('#tagline').fill(tagline);
		await page.getByRole('button', { name: 'Send for review' }).click();
		await expect(page.getByText('Sent to staff. Nothing needed from you.')).toBeVisible();
		await expectAccessible(page);

		// A revision that went through isn't offered back as unsent changes. A request page with a draft opens its
		// editor with the draft in it, a frame after hydrating.
		const note = `Moved to Fridays (${testInfo.project.name})`;
		await page.getByRole('button', { name: 'Edit request' }).click();
		await page.getByLabel('Note to moderators').fill(note);
		await page.getByRole('button', { name: 'Save and resubmit' }).click();
		await expect(page.getByText(note, { exact: true })).toBeVisible();
		await page.reload();
		await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
		await page.evaluate(() => new Promise(requestAnimationFrame));
		await expect(page.getByText(/Your unsent changes from/)).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Edit request' })).toBeVisible();
		await signOut(page);

		await signIn(page, 'ada.test', 'ada-pass', '/admin/requests');
		await expectAccessible(page);
		await page.getByRole('link', { name: /Changes: Saffron Social/ }).click();
		await expect(page.getByText(tagline)).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('radio', { name: 'Approve and publish' }).check();
		await page.getByRole('button', { name: 'Submit decision' }).click();
		await expect(page.getByText('Approved and published')).toBeVisible();

		await page.goto('/admin/audit');
		// The newest entry; earlier projects' approvals read the same. A phone shows entries as cards, a desktop as rows.
		await expect(
			page.getByText("Approved @neon.test's change request for Saffron Social").filter({ visible: true }).first()
		).toBeVisible();
		await hydrated(page);
		await page.getByRole('button', { name: 'Verify chain' }).click();
		await expect(page.getByText(/entries verified/)).toBeVisible();
		await expectAccessible(page);

		await page.goto('/projects/saffron-social');
		await expect(page.getByText(tagline)).toBeVisible();
		await expectAccessible(page);
	});

	test('staff take a DJ out of Find DJs, they ask to be listed again, and staff list them', async ({ page }) => {
		// The seed lists neon.test. Staff's Manage link on their profile goes to the listing, which takes them out.
		await signIn(page, 'ada.test', 'ada-pass', '/@neon.test');
		await hydrated(page);
		await page.getByRole('link', { name: 'Manage' }).click();
		await expect(page.getByText(/Listed in Find DJs since/)).toBeVisible();
		await expectAccessible(page);
		page.once('dialog', (dialog) => dialog.accept());
		await page.getByRole('button', { name: 'Take out of Find DJs' }).click();
		await expect(page.getByText('Taken out of Find DJs')).toBeVisible();
		// The directory drops them once it has read the listing's deletion.
		await expect(async () => {
			await page.goto('/djs?q=neon');
			await expect(page.getByRole('link', { name: 'Neon', exact: true })).toHaveCount(0, { timeout: 2_000 });
		}).toPass({ timeout: 30_000 });
		await signOut(page);

		await signIn(page, 'neon.test', 'neon-pass', '/dashboard/profile');
		await expect(page.getByRole('heading', { level: 1, name: 'Your profile' })).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('checkbox', { name: 'Take inquiries' }).check();
		await page.getByRole('button', { name: 'Save profile' }).click();
		await expect(page.getByText('Saved. Your profile shows the changes now.')).toBeVisible();
		await page.getByRole('button', { name: 'Ask to be listed' }).click();
		await expect(page.getByText('Sent to staff. Nothing needed from you.')).toBeVisible();
		await signOut(page);

		await signIn(page, 'ada.test', 'ada-pass', '/admin/requests?kind=list');
		await page.getByRole('link', { name: 'Listing: @neon.test' }).first().click();
		await expect(page.getByRole('heading', { name: 'Profile to list' })).toBeVisible();
		await expect(page.getByText('Hypnotic techno for the last hours of the night')).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('radio', { name: 'Approve and list' }).check();
		await page.getByRole('button', { name: 'Submit decision' }).click();
		await expect(page.getByText('Approved and listed in Find DJs')).toBeVisible();

		await page.goto('/djs?q=neon');
		await expect(page.getByRole('link', { name: 'Neon', exact: true })).toHaveAttribute('href', '/@neon.test');
		await expectAccessible(page);
		await signOut(page);

		// A promoter finds them in Find DJs and sends them an inquiry from their profile.
		await signIn(page, 'pat.test', 'pat-pass', '/djs?q=neon');
		await page.getByRole('link', { name: 'Neon', exact: true }).click();
		await expect(page).toHaveURL('/@neon.test');
		await page.getByRole('link', { name: 'Send inquiry' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Inquire with Neon', exact: true })).toBeVisible();
		await expectAccessible(page);
		await page.locator('#title').fill('Listed Night');
		await page.locator('#message').fill('Would you play our listed night?');
		await page.getByRole('button', { name: 'Send inquiry' }).click();
		await expect(page.getByRole('heading', { name: 'Listed Night' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Neon', exact: true })).toHaveAttribute('href', '/@neon.test');
	});

	test("a project's manager goes from its public page to its dashboard, and others can't", async ({
		page,
		expectRefusals
	}) => {
		// The dashboard and the staff console turn the second account away.
		expectRefusals(403);
		await signIn(page, 'neon.test', 'neon-pass', '/projects/neon-tide');
		await page.getByRole('link', { name: 'Manage', exact: true }).click();
		await expect(page).toHaveURL('/dashboard/projects/neon-tide');
		await expect(page.getByRole('heading', { level: 1, name: 'Neon Tide' })).toBeVisible();
		await expectAccessible(page);
		await signOut(page);

		await signIn(page, 'pat.test', 'pat-pass', '/projects/neon-tide');
		await expect(page.getByRole('link', { name: 'Manage', exact: true })).toHaveCount(0);
		await page.goto('/dashboard/projects/neon-tide');
		await expect(page.getByText("Only this project's managers can manage it")).toBeVisible();
		// The staff console turns non-staff away before any of its pages load.
		const admin = await page.goto('/admin/requests');
		expect(admin?.status()).toBe(403);
		await expect(page.getByText('Only moderators and admins can see this page')).toBeVisible();

		// SvelteKit routes an encoded path to the same pages, so it's turned away just the same. A data
		// request shows it: past a refusing layout, it would still carry the page's own data.
		for (const path of ['/%61dmin/__data.json', '/adm%69n/requests/__data.json', '/%61dmin/audit/__data.json']) {
			const response = await page.request.get(path, { maxRedirects: 0 });
			expect(response.status(), path).toBe(403);
			expect(await response.text(), path).not.toContain('"type":"data"');
		}

		await signOut(page);
	});

	test('an admin turns a flag on for one account, and only that account gets it', async ({
		browser,
		baseURL,
		request
	}) => {
		const session = async (handle: string, password: string, next: string) => {
			const context = await browser.newContext({ baseURL });
			keepPdsCookies(context);
			const page = await context.newPage();
			await signIn(page, handle, password, next);

			return page;
		};

		// What the root layout hands a page, since this flag gates nothing to look at. SvelteKit flattens it: values are indexes.
		// The home page streams, so the reply is a line of JSON per chunk, and the layouts are all in the first.
		const flagOn = async (get: typeof request.get) => {
			const [first] = (await (await get('/__data.json')).text()).split('\n');
			const [{ data }] = pageData.parse(JSON.parse(first)).nodes;
			const flags = data.map((value) => flagsAt.safeParse(value)).find(({ success }) => success)?.data;

			return data[flags?.parityCanary ?? -1];
		};

		const ada = await session('ada.test', 'ada-pass', '/admin/flags/parityCanary');
		await expect(ada.getByRole('heading', { name: 'parityCanary' })).toBeVisible();
		await expectAccessible(ada);
		// The form binds its fields, so hydrating would wipe what was typed before it.
		await hydrated(ada);
		await ada.getByLabel('Accounts', { exact: true }).fill('milo.test');
		await ada.getByRole('button', { name: 'Save' }).click();
		await expect(ada.getByText('Flag saved')).toBeVisible();
		await ada.goto('/admin/flags');
		await expect(entry(ada, 'parityCanary').getByText('1 account')).toBeVisible();
		await expectAccessible(ada);
		await ada.goto('/admin/flags/groups');
		await expectAccessible(ada);

		const milo = await session('milo.test', 'milo-pass', '/dashboard');
		expect(await flagOn((url) => milo.request.get(url))).toBe(true);
		expect(await flagOn((url) => ada.request.get(url))).toBe(false);
		expect(await flagOn((url) => request.get(url))).toBe(false);

		// Off for everyone keeps who it was for, and turning it back on gives them it again.
		await ada.goto('/admin/flags/parityCanary');
		await expect(ada.locator('html')).toHaveAttribute('data-hydrated', '');
		await ada.getByRole('switch', { name: 'Off for everyone' }).check();
		await ada.getByRole('button', { name: 'Save' }).click();
		await expect(ada.getByText('Flag saved')).toBeVisible();
		expect(await flagOn((url) => milo.request.get(url))).toBe(false);
		await expect(ada.getByLabel('Accounts', { exact: true })).toHaveValue('milo.test');
		await expectAccessible(ada);

		// A preview changes what this browser sees and no one else's, until it's cleared.
		await ada.getByRole('button', { name: 'On for me' }).click();
		await expect(ada.getByRole('status').filter({ hasText: 'Previewing parityCanary on' })).toBeVisible();
		expect(await flagOn((url) => ada.request.get(url))).toBe(true);
		expect(await flagOn((url) => milo.request.get(url))).toBe(false);
		expect(await flagOn((url) => request.get(url))).toBe(false);
		await expectAccessible(ada);
		await ada.getByRole('button', { name: 'Clear' }).click();
		await expect(ada.getByRole('status').filter({ hasText: 'Previewing' })).toBeHidden();
		expect(await flagOn((url) => ada.request.get(url))).toBe(false);

		await ada.getByRole('switch', { name: 'Off for everyone' }).uncheck();
		await ada.getByRole('button', { name: 'Save' }).click();
		await expect(ada.getByText('Flag saved')).toBeVisible();
		expect(await flagOn((url) => milo.request.get(url))).toBe(true);

		await ada.goto('/admin/flags/parityCanary');
		// Before hydrating, Svelte can't tell a textarea someone emptied from one it hasn't filled yet, and fills it.
		await expect(ada.locator('html')).toHaveAttribute('data-hydrated', '');
		await ada.getByLabel('Accounts', { exact: true }).fill('');
		await ada.getByRole('button', { name: 'Save' }).click();
		await expect(ada.getByText('Flag saved')).toBeVisible();
		expect(await flagOn((url) => milo.request.get(url))).toBe(false);
		await ada.context().close();
		await milo.context().close();
	});

	test("an admin verifies a project's manager on Bluesky, then removes it", async ({ page }) => {
		await signIn(page, 'ada.test', 'ada-pass', '/admin/projects/neon-tide');
		const managers = page.locator('form[action="?/managers"]');
		await managers.getByRole('link', { name: 'Verify' }).click();
		// The manager's handle, or their DID until the app has learned the handle.
		await expect(page.getByLabel('Handle or DID')).not.toHaveValue('');
		await expectAccessible(page);
		await page.getByRole('button', { name: 'Verify', exact: true }).click();
		await expect(page.getByText('Verified @neon.test as “Neon”')).toBeVisible();
		const row = entry(page, '@neon.test');
		await expect(row.getByText('Verified', { exact: true })).toBeVisible();
		await expectAccessible(page);

		await page.goto('/admin/projects/neon-tide');
		await expect(managers.getByText('Verified', { exact: true })).toBeVisible();

		await page.goto('/admin/verifications');
		page.once('dialog', (dialog) => dialog.accept());
		await hydrated(page);
		await row.getByRole('button', { name: 'Remove' }).click();
		await expect(page.getByText('Verification removed')).toBeVisible();
		await expect(row).toHaveCount(0);
	});

	test('someone asks to see a press kit, and a manager lets them in', async ({ page }) => {
		await signIn(page, 'milo.test', 'milo-pass', '/@neon.test?tab=press-kits');
		await hydrated(page);
		await page
			.getByRole('tabpanel', { name: 'Press kits' })
			.getByRole('link', { name: /^Clubs/ })
			.click();
		await expect(page.getByRole('heading', { name: 'The rest of this press kit' })).toBeVisible();
		await expect(page.getByText('bookings@neon-tide.test')).toHaveCount(0);
		await expectAccessible(page);
		const kit = new URL(page.url()).pathname;
		const rkey = kit.split('/').at(-1)!;
		expect(kit).toBe(`/@neon.test/press-kits/${rkey}`);
		await hydrated(page);

		// The public page only links to the form, which is on the dashboard.
		await page.getByRole('link', { name: 'Ask for access' }).click();
		await expect(page).toHaveURL(`/dashboard/access/${rkey}`);
		await expectAccessible(page);
		await page.getByLabel(/Message/).fill('Writing about Berlin residents');
		await page.getByRole('button', { name: 'Ask for access' }).click();
		await expect(page.getByText(/You asked on/)).toBeVisible();
		await page.goto(kit);
		await expect(page.getByText(/You asked on/)).toBeVisible();
		await hydrated(page);
		await signOut(page);

		// The dashboard's press kits say who's waiting, and lead to the answer.
		const access = `/dashboard/press-kits/${rkey}/access`;
		await signIn(page, 'neon.test', 'neon-pass', '/dashboard/press-kits');
		await expectAccessible(page);
		await page.getByRole('link', { name: 'Answer @milo.test about Clubs' }).click();
		await expect(page).toHaveURL(access);
		await expectAccessible(page);
		await page
			.getByRole('listitem')
			.filter({ hasText: 'Writing about Berlin residents' })
			.getByRole('button', { name: 'Let in' })
			.click();
		await expect(page.getByText('Approved. They can see the whole press kit now.')).toBeVisible();
		await signOut(page);

		await signIn(page, 'milo.test', 'milo-pass', kit);
		await expect(page.getByText('bookings@neon-tide.test')).toBeVisible();
		await expect(page.getByRole('link', { name: 'Halle Nord closing set (promo)' })).toBeVisible();
		await expectAccessible(page);
		await signOut(page);

		// Each browser runs against the same network, so the manager takes access away again.
		await signIn(page, 'neon.test', 'neon-pass', access);
		await page.getByRole('listitem').filter({ hasText: '@milo.test' }).getByRole('button', { name: 'Remove' }).click();
		await expect(page.getByText('Access removed.')).toBeVisible();
	});

	test('a fan follows a DJ and sees their shows under Following', async ({ page }) => {
		await signIn(page, 'milo.test', 'milo-pass', '/@kestrel.test');
		await page.getByRole('button', { name: /^Follow \d/ }).click();
		await expect(page.getByRole('button', { name: /^Following \d/ })).toHaveAttribute('aria-pressed', 'true');
		await expectAccessible(page);

		await page.goto('/shows?view=following');
		await expect(page.getByText('Tidal Hours', { exact: true })).toBeVisible();
		await expectAccessible(page);

		// Each browser runs against the same network, so the fan unfollows again.
		await page.goto('/@kestrel.test');
		await hydrated(page);
		await page.getByRole('button', { name: /^Following \d/ }).click();
		await expect(page.getByRole('button', { name: /^Follow \d/ })).toHaveAttribute('aria-pressed', 'false');
	});

	test('a fan follows a person from their profile, apart from the projects they play in', async ({ page }) => {
		await page.goto('/@neon.test');
		await expect(page.getByRole('link', { name: /^Follow \d/ })).toHaveAttribute(
			'href',
			'/login?next=%2F%40neon.test%23follow'
		);

		await signIn(page, 'milo.test', 'milo-pass', '/@neon.test');
		await page.getByRole('button', { name: /^Follow \d/ }).click();
		await expect(page.getByRole('button', { name: /^Following \d/ })).toHaveAttribute('aria-pressed', 'true');
		await expectAccessible(page);

		// Following neon.test isn't following Saffron Social, which they manage.
		await page.goto('/projects/saffron-social');
		await expect(page.getByRole('button', { name: /^Follow \d/ })).toHaveAttribute('aria-pressed', 'false');

		// Each browser runs against the same network, so the fan unfollows again.
		await page.goto('/@neon.test');
		await hydrated(page);
		await page.getByRole('button', { name: /^Following \d/ }).click();
		await expect(page.getByRole('button', { name: /^Follow \d/ })).toHaveAttribute('aria-pressed', 'false');
	});

	test('a DJ announces a show, cancels it, and deletes it', async ({ page, expectRefusals }, testInfo) => {
		// The first save has no venue coordinates, which the server refuses.
		expectRefusals(400);
		const name = `Basement rave (${testInfo.project.name})`;
		const date = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
		const listed = page.getByRole('listitem').filter({ hasText: name });

		/** Their profile's shows once the directory has read the change, with `check` passing on them. */
		const onProfile = (check: () => Promise<void>) =>
			expect(async () => {
				await page.goto('/@kestrel.test?tab=shows');
				// Leaving before its scripts load cuts off their imports, which WebKit throws uncaught.
				await hydrated(page);
				await check();
			}).toPass({ timeout: 30_000 });

		await signIn(page, 'kestrel.test', 'kestrel-pass', '/dashboard/shows/new');
		await expectAccessible(page);
		await page.locator('#name').fill(name);
		await page.locator('#date').fill(date);
		await page.locator('#start').fill('23:00');
		await page.locator('#end').fill('05:00');
		await page.locator('#city').fill('Berlin');
		await page.locator('#country').fill('DE');
		await page.getByRole('button', { name: 'Announce show' }).click();
		await expect(page.getByRole('alert')).toContainText("Pick the venue's city from the search");
		// The failed save is a full page load, and hydrating the form resets its coordinates, so wait for that first.
		await hydrated(page);
		// The e2e network has no geocoder, so this stands in for picking Berlin from the city search.
		await page.locator('input[name="latE6"]').evaluate((input: HTMLInputElement) => (input.value = '52520000'));
		await page.locator('input[name="lngE6"]').evaluate((input: HTMLInputElement) => (input.value = '13405000'));
		await page.getByRole('button', { name: 'Announce show' }).click();
		// Saving stays on the show and says so, with the way to where it's listed.
		await expect(page.getByRole('status').filter({ hasText: 'Announced.' })).toBeVisible();
		await expect(page.getByRole('link', { name: "See it on Kestrel's page" })).toHaveAttribute(
			'href',
			'/@kestrel.test'
		);
		await expectAccessible(page);
		const show = new URL(page.url()).pathname;
		expect(show).toMatch(/^\/dashboard\/shows\/[^/]+$/);
		await onProfile(() => expect(listed).toContainText('23:00 to 05:00', { timeout: 2_000 }));

		await page.goto(show);
		await page.getByLabel('This show is cancelled').check();
		await page.getByRole('button', { name: 'Save changes' }).click();
		await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
		await onProfile(() => expect(listed).toContainText('Cancelled', { timeout: 2_000 }));

		await page.goto(show);
		// Deleting asks once more, as a press kit's does, then goes to their profile. Asking needs the page's scripts.
		await hydrated(page);
		await page.getByRole('button', { name: 'Delete…' }).click();
		await page.getByRole('button', { name: 'Delete show' }).click();
		await expect(page).toHaveURL('/@kestrel.test#shows');
		await hydrated(page);
		await onProfile(() => expect(listed).toHaveCount(0, { timeout: 2_000 }));
	});

	test('a promoter finds a DJ in Find DJs, and saves them to their planner', async ({ page }) => {
		await signIn(page, 'pat.test', 'pat-pass', '/djs?q=kestrel');
		await page.getByRole('link', { name: 'Kestrel', exact: true }).click();
		await expect(page).toHaveURL(/\/@kestrel\.test$/);
		await hydrated(page);
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
		await expectAccessible(page);

		await page.goto('/dashboard/planner');
		const saved = page.getByRole('region', { name: 'Saved DJs' });
		await expect(saved.getByRole('link', { name: 'Kestrel', exact: true })).toHaveAttribute('href', '/@kestrel.test');
		await expectAccessible(page);

		// Each browser runs against the same network, so the save comes off again.
		await hydrated(page);
		await saved.getByRole('button', { name: 'Remove' }).click();
		await expect(saved.getByRole('link', { name: 'Kestrel', exact: true })).toBeHidden();
	});

	test('a promoter sends a booking inquiry', async ({ page }) => {
		await signIn(page, 'pat.test', 'pat-pass', '/@kestrel.test');
		await page.getByRole('link', { name: 'Send inquiry' }).click();
		await expect(page.getByRole('heading', { level: 1, name: 'Inquire with Kestrel', exact: true })).toBeVisible();
		await expectAccessible(page);
		await page.locator('#title').fill('Basement Sessions');
		await page.locator('#date').fill('2026-12-12');
		await page.locator('#message').fill('Would you play our December basement night?');
		await page.getByRole('button', { name: 'Send inquiry' }).click();
		await expect(page.getByRole('heading', { name: 'Basement Sessions' })).toBeVisible();
		await page.locator('#text').fill('Budget is flexible.');
		await page.getByRole('button', { name: 'Send' }).click();
		await expect(page.getByText('Budget is flexible.')).toBeVisible();
		await expectAccessible(page);
		const thread = new URL(page.url()).pathname;
		await signOut(page);

		// Once it's confirmed, the DJ can announce it, starting from the inquiry's details.
		await signIn(page, 'kestrel.test', 'kestrel-pass', thread);
		await expect(page.getByRole('link', { name: 'Announce this show' })).toHaveCount(0);
		// Confirming settles the booking, so it asks once more before it goes.
		await page.getByRole('button', { name: 'Confirm booking' }).click();
		await page.getByRole('button', { name: 'Confirm booking' }).click();
		await page.getByRole('link', { name: 'Announce this show' }).click();
		await expect(page.locator('#name')).toHaveValue('Basement Sessions');
		await expect(page.locator('#date')).toHaveValue('2026-12-12');
		await expectAccessible(page);
	});
});

test.describe('bug reports', () => {
	test("signed out, Report a bug opens GitHub's form with the page and browser filled in", async ({
		page,
		request
	}) => {
		await page.goto('/match');
		const link = page.getByRole('contentinfo').getByRole('link', { name: 'Report a bug' });
		await expect(link).toHaveAttribute('href', '/report?from=%2Fmatch');
		// Followed by hand, so the test never loads GitHub.
		const response = await request.get('/report?from=%2Fmatch', { maxRedirects: 0 });
		const github = new URL(response.headers().location);
		expect(github.origin + github.pathname).toBe('https://github.com/cutenode/localnetwork/issues/new');
		expect(github.searchParams.get('template')).toBe('web-bug.yml');
		expect(github.searchParams.get('steps')).toContain('/match');
	});

	test('signed in, someone approves posting once and reports a bug from their own account', async ({
		page
	}, testInfo) => {
		// An account of its own for each run and browser: an approval stays with the account across sign-ins, and each
		// browser runs against the same network.
		const name = `bug${testInfo.project.name.slice(0, 6)}${Date.now().toString(36).slice(-5)}`;
		const handle = `${name}.test`;
		const secret = `${name}-pass`;

		const made = await page.request.post(`${PDS}/xrpc/com.atproto.server.createAccount`, {
			data: { handle, email: `${name}@example.test`, password: secret }
		});

		expect(made.ok()).toBe(true);
		// A fresh sign-in asks only for what the site needs, so posting has to be approved first.
		await signIn(page, handle, secret, '/match');
		await page.getByRole('contentinfo').getByRole('link', { name: 'Report a bug' }).click();
		await expect(page.getByRole('heading', { name: 'Approve posting first' })).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('button', { name: 'Approve' }).click();
		// The PDS may ask for the password again before it shows what's being approved.
		const password = page.locator('input[type="password"]');
		const authorize = page.getByRole('button', { name: 'Authorize' });
		await expect(password.or(authorize).first()).toBeVisible();

		if (await password.isVisible()) {
			await password.fill(secret);
			await page.getByRole('button', { name: 'Sign in' }).click();
		}

		await authorize.click();
		await page.waitForURL((url) => url.port === String(APP_PORT) && url.pathname === '/report');
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('Also sent: /match')).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('textbox', { name: 'Title' }).fill("The map doesn't load on a show");
		await page.getByRole('textbox', { name: 'What happened?' }).fill('I added a venue and the map stayed grey.');
		await page.getByRole('button', { name: 'Post report' }).click();
		await expect(page.getByRole('heading', { name: "Thanks, it's posted" })).toBeVisible();
		await expect(page.getByRole('link', { name: 'View your report' })).toHaveAttribute(
			'href',
			/^https:\/\/userinput\.app\/d\/did:plc:[a-z0-9]+\/[a-z0-9]+$/
		);
		await expectAccessible(page);
		await signOut(page);
	});
});

test.describe('keeps what people entered', () => {
	// A 1×1 PNG.
	const png = Buffer.from(
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
		'base64'
	);

	test('a DJ with changes waiting goes back to them and sees the proposed photo', async ({ page }) => {
		await signIn(page, 'neon.test', 'neon-pass', '/dashboard/projects/neon-tide/profile');
		await page.locator('#avatar').setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: png });
		await page.getByRole('button', { name: 'Send for review' }).click();
		await expect(page.getByText('Sent to staff. Nothing needed from you.')).toBeVisible();
		const request = new URL(page.url()).pathname;

		await page.goto('/dashboard/projects/neon-tide/profile');
		await expect(page).toHaveURL(request);
		await page.waitForLoadState('networkidle');
		await hydrated(page);
		await page.getByRole('button', { name: 'Edit request' }).click();
		const photo = page.locator('form img');
		await expect(photo).toBeVisible();
		await expectAccessible(page);
		expect((await page.request.get((await photo.getAttribute('src'))!)).ok()).toBe(true);
		await page.getByLabel('Remove the current image').check();
		await page.getByRole('button', { name: 'Save and resubmit' }).click();
		// The editor stays open after a revise, now without a photo.
		await expect(page.getByLabel('Remove the current image')).toHaveCount(0);
		await expect(photo).toHaveCount(0);

		page.once('dialog', (dialog) => dialog.accept());
		await page.getByRole('button', { name: 'Withdraw' }).click();
		await expect(page.getByText('Request withdrawn')).toBeVisible();
	});

	test('the profile and press kit editors keep what was entered before the page hydrated', async ({ page }) => {
		await signIn(page, 'neon.test', 'neon-pass');

		const tagline = page.getByLabel('Tagline');
		const bio = page.getByLabel('Bio', { exact: true });
		const modular = page.locator('input[name="formats"][value="modular"]');
		const fee = page.getByLabel('What this fee covers').first();

		await beforeHydration(page, '/dashboard/projects/neon-tide/profile', async () => {
			await tagline.fill('Typed before the script loaded');
			await bio.fill('A bio typed early');
			await modular.locator('xpath=..').click();
			await fee.fill('Warehouse nights');
		});
		await expect(tagline).toHaveValue('Typed before the script loaded');
		await expect(bio).toHaveValue('A bio typed early');
		await expect(modular).toBeChecked();
		await expect(fee).toHaveValue('Warehouse nights');

		const kitHeadline = page.getByLabel('Headline');
		const longBio = page.getByLabel('Full bio');
		// One of the common presets, which the editor offers before any rule is set.
		const open = page.getByRole('radio', { name: /^Promoters automatically/ });
		const quote = page.getByLabel('Quote 1', { exact: true });

		await beforeHydration(page, '/@neon.test/press-kits/new', async () => {
			await kitHeadline.fill('Typed before the script loaded');
			await longBio.fill('A full bio typed early');
			await open.check();
			await quote.fill('Relentless');
		});
		await expect(kitHeadline).toHaveValue('Typed before the script loaded');
		await expect(longBio).toHaveValue('A full bio typed early');
		await expect(open).toBeChecked();
		await expect(quote).toHaveValue('Relentless');
		// Picking a preset before the script loaded still sets the rules it stands for. The table of rules only shows
		// for your own mix, so the radio is read as the form would send it.
		await expect(page.locator('input[name="access.promoters"][value="auto"]')).toBeChecked();
		await expect(page.locator('input[name="access.anyone"][value="review"]')).toBeChecked();
	});

	test('a claim can change its relationship and links when revised', async ({ page }) => {
		await signIn(page, 'pat.test', 'pat-pass', '/dashboard/claim/halflight');
		await expectAccessible(page);
		await page.getByLabel("I'm their booking agent").check();
		await page.locator('#evidence').fill('I book them; see the bio link');
		await page.locator('#links').fill('https://example.test/bio');
		await page.getByRole('button', { name: 'Submit claim' }).click();
		await expect(page.getByText('Sent to staff. Nothing needed from you.')).toBeVisible();
		await page.waitForLoadState('networkidle');

		await page.getByRole('button', { name: 'Edit request' }).click();
		await expect(page.locator('#links')).toHaveValue('https://example.test/bio');
		await page.getByLabel("I'm their manager").check();
		await page.locator('#links').fill('https://example.test/bio\nhttps://example.test/roster');
		await page.getByRole('button', { name: 'Save and resubmit' }).click();
		await expect(page.getByText("Relationship: I'm their manager")).toBeVisible();
		await expect(page.getByRole('link', { name: 'https://example.test/roster' })).toBeVisible();
		await expectAccessible(page);
		await page.waitForLoadState('networkidle');

		page.once('dialog', (dialog) => dialog.accept());
		await page.getByRole('button', { name: 'Withdraw' }).click();
		await expect(page.getByText('Request withdrawn')).toBeVisible();
	});

	test('the planner keeps a show that could not be saved, within the record limits', async ({
		page,
		expectRefusals
	}) => {
		expectRefusals(400);
		await signIn(page, 'pat.test', 'pat-pass', '/dashboard/planner/shows/new');
		await expect(page.locator('#title')).toHaveAttribute('maxlength', '120');
		await expect(page.locator('#venue')).toHaveAttribute('maxlength', '120');
		await expect(page.locator('#notes')).toHaveAttribute('maxlength', '2000');
		await page.locator('#title').fill('Echo Night');
		await page.locator('#venue').fill('The Lot');
		await page.locator('#capacity').fill('2000000');
		await page.locator('#notes').fill('Bring records');
		await page.getByRole('button', { name: 'Save show' }).click();
		await expect(page.getByRole('alert')).toContainText('capacity');
		await expectAccessible(page);
		await expect(page.locator('#title')).toHaveValue('Echo Night');
		await expect(page.locator('#venue')).toHaveValue('The Lot');
		await expect(page.locator('#notes')).toHaveValue('Bring records');
	});

	test('an inquiry from a planner show starts from its details, and keeps an unsent message', async ({ page }) => {
		// pat.test saves Kestrel, a listed DJ, and plans a night with them on the lineup.
		await signIn(page, 'pat.test', 'pat-pass', '/@kestrel.test');
		await hydrated(page);
		await page.getByRole('button', { name: 'Save' }).click();
		await expect(page.getByRole('button', { name: 'Saved' })).toBeVisible();
		await page.goto('/dashboard/planner/shows/new');
		await hydrated(page);
		await page.locator('#title').fill('Rooftop Rave');
		await page.locator('#date').fill('2026-12-19');
		await page.getByLabel('Add a saved DJ').selectOption({ label: 'Kestrel' });
		await page.getByRole('button', { name: 'Add', exact: true }).click();
		await page.getByRole('button', { name: 'Save show' }).click();
		await expect(page.getByRole('heading', { name: 'Rooftop Rave' })).toBeVisible();
		await expectAccessible(page);
		await page.getByRole('link', { name: 'Inquire with Kestrel' }).click();
		await expect(page.locator('#title')).toHaveValue('Rooftop Rave');
		await expect(page.locator('#date')).toHaveValue('2026-12-19');
		await expect(page.getByText('in your planner')).toBeVisible();

		await hydrated(page);
		await page.locator('#message').fill('Would you close our rooftop night?');
		await page.reload();
		await expect(page.locator('#message')).toHaveValue('Would you close our rooftop night?');
		await expect(page.getByRole('status').filter({ hasText: 'unsent changes' })).toBeVisible();
		await expectAccessible(page);

		// Signing out drops it, so the next person on this browser doesn't find it, even when the page's scripts
		// never saw the sign-out: here it's posted from outside the page, as a form posts without scripts.
		const inquiry = page.url();

		expect((await page.request.post('/logout', { maxRedirects: 0 })).status()).toBe(303);
		await page.goto('/');
		await hydrated(page);
		const drafts = () => Object.keys(localStorage).filter((key) => key.startsWith('ln:draft:'));
		expect(await page.evaluate(drafts)).toEqual([]);
		await signIn(page, 'pat.test', 'pat-pass', new URL(inquiry).pathname + new URL(inquiry).search);
		await expect(page.locator('#title')).toHaveValue('Rooftop Rave');
		await page.locator('#message').fill('Would you close our rooftop night?');

		await page.getByRole('button', { name: 'Send inquiry' }).click();
		await expect(page.getByRole('heading', { name: 'Rooftop Rave' })).toBeVisible();
		// Sent, the draft is gone.
		await page.goto(inquiry);
		await hydrated(page);
		await expect(page.locator('#message')).toHaveValue('');

		// Each browser runs against the same network, so Kestrel comes off the saved list again.
		await page.goto('/@kestrel.test');
		await hydrated(page);
		await page.getByRole('button', { name: 'Saved' }).click();
		await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
	});

	test('a failed save from the matcher keeps the search and the lineup picks', async ({ page, expectRefusals }) => {
		expectRefusals(400);
		const place = `${'Long venue name '.repeat(8)}Berlin`;
		await signIn(page, 'pat.test', 'pat-pass');
		await page.goto(`/match?go=1&place=${encodeURIComponent(place)}&lat=52.52&lng=13.405&radius=50&genres=techno`);
		await page.waitForLoadState('networkidle');
		const first = page.locator('ol > li').first();
		await expect(first.getByRole('link', { name: 'Neon', exact: true })).toBeVisible();
		await first.getByLabel('Lineup').check();
		await page.getByRole('button', { name: 'Save show to planner' }).click();
		await expect(page.getByRole('alert')).toBeVisible();
		await expect(first.getByRole('link', { name: 'Neon', exact: true })).toBeVisible();
		await expect(first.getByLabel('Lineup')).toBeChecked();
		await expectAccessible(page);
	});
});
