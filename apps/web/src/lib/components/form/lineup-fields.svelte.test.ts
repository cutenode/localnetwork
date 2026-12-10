import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { AddUnclaimedDjResponse, UnclaimedDjOption } from '#lib/unclaimed-djs.ts';
import LineupFields from './LineupFields.svelte';

const PARTY = 'at://did:plc:root/computer.localnetwork.space.party/3kparty';

const ada: UnclaimedDjOption = {
	uri: 'at://did:plc:root/computer.localnetwork.performer.unclaimed/3kada22222222',
	rkey: '3kada22222222',
	name: 'DJ Ada',
	links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' }],
	path: '/dj/3kada22222222/dj-ada'
};

/**
 * Stands in for `/api/unclaimed-djs`: DJs by name (`byName`) and by link (`byLink`), and `added` for an add. Returns
 * what was asked, in order, with each add's body.
 */
function serve(options: {
	byName?: Record<string, UnclaimedDjOption[]>;
	byLink?: UnclaimedDjOption[];
	added?: AddUnclaimedDjResponse;
	status?: number;
}) {
	const asked: string[] = [];

	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		if (init?.method === 'POST') {
			asked.push(`POST ${await new Request(new URL(url, location.href), init).text()}`);

			return Response.json(options.added, { status: options.status ?? 200 });
		}

		const { searchParams } = new URL(url, location.href);
		asked.push(url);
		const links = searchParams.getAll('link');

		return Response.json({
			djs: links.length ? (options.byLink ?? []) : (options.byName?.[searchParams.get('q') ?? ''] ?? [])
		});
	});

	return asked;
}

/** The lineup's performers as the form would post them. */
const posted = () =>
	[...document.querySelectorAll<HTMLInputElement>('input[name=performer]')].map((input) => input.value);

const open = () => page.getByRole('button', { name: 'Add someone not on Local Network' }).click();

afterEach(() => vi.unstubAllGlobals());

describe('LineupFields', () => {
	it('picks a DJ another lineup added by name, and shows them by name in the first empty row', async () => {
		// Arrange
		const asked = serve({ byName: { Ada: [ada] } });
		await render(LineupFields, { party: PARTY });

		// Act
		await open();
		await page.getByRole('combobox', { name: 'Name' }).fill('Ada');
		await page.getByRole('option', { name: 'DJ Ada soundcloud.com/ada' }).click();

		// Assert
		expect(asked).toEqual(['/api/unclaimed-djs?q=Ada']);
		await expect.element(page.getByText('DJ Ada')).toBeVisible();
		await expect.element(page.getByText('Not on Local Network yet')).toBeVisible();
		expect(posted()).toEqual([ada.path]);
		await expect.element(page.getByRole('combobox', { name: 'Name' })).not.toBeInTheDocument();
	});

	it('says whose a pasted link is, and uses that DJ in one step', async () => {
		// Arrange
		serve({ byLink: [ada] });
		await render(LineupFields, { party: PARTY, saved: [{ name: '@bo.test', href: '/@bo.test', value: 'bo.test' }] });

		// Act
		await open();
		await page.getByRole('textbox', { name: 'Links (optional)' }).fill('soundcloud.com/ada');
		await page.getByRole('combobox', { name: 'Name' }).click();
		await page.getByRole('button', { name: 'Use DJ Ada' }).click();

		// Assert
		expect(posted()).toEqual(['bo.test', ada.path]);
	});

	it('adds someone new by name and links, and keeps the fields with the reason when it is refused', async () => {
		// Arrange
		const asked = serve({ added: { error: '"mailto:x" isn\'t a web link' }, status: 400 });
		await render(LineupFields, { party: PARTY });

		// Act
		await open();
		await page.getByRole('combobox', { name: 'Name' }).fill('Bo');
		await page.getByRole('textbox', { name: 'Links (optional)' }).fill('mailto:x');
		await page.getByRole('button', { name: 'Add to lineup' }).click();

		// Assert
		await expect.element(page.getByRole('alert')).toHaveTextContent('"mailto:x" isn\'t a web link');
		// The name's debounced search can land before or after the add, so pick the add out by its method.
		expect(asked.filter((request) => request.startsWith('POST '))).toEqual([
			`POST ${JSON.stringify({ party: PARTY, name: 'Bo', links: ['mailto:x'] })}`
		]);
		expect(posted()).toEqual(['']);

		// Act
		serve({ added: { dj: { ...ada, name: 'Bo', path: '/dj/3kbo222222222/bo' }, reused: false } });
		await page.getByRole('button', { name: 'Add to lineup' }).click();

		// Assert: the add answers after the click, so this waits for the row it fills.
		await expect.element(page.getByText('Not on Local Network yet')).toBeVisible();
		expect(posted()).toEqual(['/dj/3kbo222222222/bo']);
	});

	it("says when it can't reach the site, and closes on Cancel", async () => {
		// Arrange
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('offline');
		});
		await render(LineupFields, { party: PARTY });

		// Act
		await open();
		await page.getByRole('combobox', { name: 'Name' }).fill('Bo');
		await page.getByRole('button', { name: 'Add to lineup' }).click();

		// Assert
		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent("Couldn't add them. Check your connection and try again.");
		await page.getByRole('button', { name: 'Cancel' }).click();
		await expect.element(page.getByRole('button', { name: 'Add someone not on Local Network' })).toBeVisible();
	});

	it('puts a picked DJ in the empty row after the filled ones, keeping its set times', async () => {
		// Arrange
		serve({ byName: { Ada: [ada] } });
		await render(LineupFields, { party: PARTY, saved: [{ name: '@bo.test', href: '/@bo.test', value: 'bo.test' }] });
		await page.getByRole('button', { name: 'Add to lineup' }).click();
		await page.getByLabelText('Set starts').nth(1).fill('01:00');

		// Act
		await open();
		await page.getByRole('combobox', { name: 'Name' }).fill('Ada');
		await page.getByRole('option', { name: 'DJ Ada soundcloud.com/ada' }).click();

		// Assert
		expect(posted()).toEqual(['bo.test', ada.path]);
		expect(
			[...document.querySelectorAll<HTMLInputElement>('input[name=setStart]')].map((input) => input.value)
		).toEqual(['', '01:00']);
	});

	it('forgets whose a link was once it is cleared', async () => {
		// Arrange
		serve({ byLink: [ada] });
		await render(LineupFields, { party: PARTY });
		await open();
		const links = page.getByRole('textbox', { name: 'Links (optional)' });

		// Act
		await links.fill('soundcloud.com/ada');
		await page.getByRole('combobox', { name: 'Name' }).click();

		// Assert
		await expect.element(page.getByText("That link is DJ Ada's.")).toBeVisible();

		// Act
		await links.fill('');
		await page.getByRole('combobox', { name: 'Name' }).click();

		// Assert
		await expect.element(page.getByText("That link is DJ Ada's.")).not.toBeInTheDocument();
	});

	it("says nothing about whose a link is when it can't reach the site to check", async () => {
		// Arrange
		serve({ byLink: [ada] });
		await render(LineupFields, { party: PARTY });
		await open();
		const links = page.getByRole('textbox', { name: 'Links (optional)' });
		await links.fill('soundcloud.com/ada');
		await page.getByRole('combobox', { name: 'Name' }).click();
		await expect.element(page.getByText("That link is DJ Ada's.")).toBeVisible();
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('offline');
		});

		// Act
		await links.fill('soundcloud.com/ada mixcloud.com/ada');
		await page.getByRole('combobox', { name: 'Name' }).click();

		// Assert
		await expect.element(page.getByText("That link is DJ Ada's.")).not.toBeInTheDocument();
		expect(page.getByRole('alert').elements()).toHaveLength(0);
	});

	it('drops the suggestions when the site turns a search away, as its rate limit does', async () => {
		// Arrange
		serve({ byName: { Ada: [ada] } });
		await render(LineupFields, { party: PARTY });
		await open();
		await page.getByRole('combobox', { name: 'Name' }).fill('Ada');
		await expect.element(page.getByRole('option', { name: 'DJ Ada soundcloud.com/ada' })).toBeVisible();
		let refused = 0;

		vi.stubGlobal('fetch', async () => {
			refused++;

			return Response.json({ error: 'Slow down' }, { status: 429 });
		});

		// Act
		await page.getByRole('combobox', { name: 'Name' }).fill('Adam');
		await expect.poll(() => refused).toBe(1);
		// A task later, the refusal has been read and the list redrawn.
		await new Promise((done) => setTimeout(done));

		// Assert
		expect(page.getByRole('option', { name: 'DJ Ada soundcloud.com/ada' }).elements()).toHaveLength(0);
	});

	it('keeps a saved unclaimed DJ by name, and offers no picker without the party or while saving', async () => {
		// Arrange
		await render(LineupFields, { saved: [{ name: 'DJ Ada', href: ada.path, value: ada.path, start: '23:00' }] });

		// Assert
		await expect.element(page.getByText('DJ Ada')).toBeVisible();
		expect(posted()).toEqual([ada.path]);
		await expect
			.element(page.getByRole('button', { name: 'Add someone not on Local Network' }))
			.not.toBeInTheDocument();
	});
});
