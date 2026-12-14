import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { EVENT_STATUS } from '#lib/shows.ts';
import { listedEvent } from '#lib/testing/listed-events.ts';
import { djLink, showOf } from '#lib/testing/shows.ts';
import ShowList from './ShowList.svelte';

/** A DJ's show, which they announced. */
const show = showOf('3s', djLink('did:plc:neon', 'neon.test', 'Neon Tide'), {
	startsAt: '2026-12-04T23:00:00+01:00',
	endsAt: undefined,
	tickets: undefined
});

const empty = { title: 'Nothing on' };

describe('ShowList', () => {
	// Headings and nights name the year only when it isn't this one, so the fixtures' 2026 needs to be this year.
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));
	});

	afterEach(() => vi.useRealTimers());

	it("lists a party's event beside a show, linking its page, party and venue, with the venue's standing", async () => {
		const events = [
			listedEvent('3mwinter', { tickets: 'https://tickets.example/winter', distanceKm: 1.5 }),
			listedEvent('3mnew', { name: 'New Year', confirmed: true, status: EVENT_STATUS.rescheduled })
		];

		await render(ShowList, { shows: [show, ...events], empty });

		const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });
		const winter = row('Winter Opening');
		await expect
			.element(winter.getByRole('link', { name: 'Winter Opening' }))
			.toHaveAttribute('href', '/party/3lzparty/3mwinter/winter-opening');
		await expect
			.element(winter.getByRole('link', { name: 'Night Shift' }))
			.toHaveAttribute('href', '/party/3lzparty/night-shift');
		await expect.element(winter.getByRole('link', { name: 'Tresor' })).toHaveAttribute('href', '/venue/3tresor/tresor');
		await expect
			.element(winter)
			.toMatchTextContent(/Waiting for the venue\s*Tresor, Berlin, 23:00 to 06:00, 1\.5 km\s*Night Shift\s*Tickets/);
		await expect.element(row('New Year')).toMatchTextContent(/New Year\s*New date\s*Confirmed/);
		// A show names its performer, linking their page, and its venue, with no link of its own and no standing.
		await expect.element(row('Tidal Hours')).toMatchTextContent(/Tidal Hours\s*Halle Nord, Berlin, 23:00\s*Neon Tide$/);
		await expect
			.element(row('Tidal Hours').getByRole('link', { name: 'Neon Tide' }))
			.toHaveAttribute('href', '/@neon.test');
		expect(row('Tidal Hours').getByRole('link', { name: 'Tidal Hours' }).elements()).toHaveLength(0);
		// Under their nights, the two events on the 5th under one heading, so no row says its night itself.
		expect(
			page
				.getByRole('heading', { level: 3 })
				.elements()
				.map((heading) => heading.textContent)
		).toEqual(['4 Friday December', '5 Saturday December']);
		await expect.element(page.getByRole('list').nth(1)).toMatchTextContent(/Winter Opening.*New Year/);
	});

	it('groups shows under their nights in order of night, and gives each its own night when they are nearest first', async () => {
		// Soonest first is by instant, so New York's Saturday comes after Berlin's early Sunday; it still goes under Saturday.
		const berlin = listedEvent('3mberlin', { name: 'Kreuzberg', startsAt: '2026-11-07T23:00:00+01:00' });
		const afters = listedEvent('3mafters', { name: 'Afters', startsAt: '2026-11-08T00:30:00+01:00' });
		const brooklyn = listedEvent('3mbrooklyn', { name: 'Brooklyn', startsAt: '2026-11-07T20:00:00-05:00' });

		const { rerender } = await render(ShowList, { shows: [berlin, afters, brooklyn], empty });

		await expect.element(page.getByRole('heading', { level: 3, name: '7 Saturday November' })).toBeInTheDocument();
		expect(
			page
				.getByRole('heading', { level: 3 })
				.elements()
				.map((heading) => heading.textContent)
		).toEqual(['7 Saturday November', '8 Sunday November']);
		await expect.element(page.getByRole('list').nth(0)).toMatchTextContent(/Kreuzberg.*Brooklyn/);
		await expect.element(page.getByRole('list').nth(1)).toMatchTextContent(/Afters/);
		expect(page.getByText('Sat 7 Nov').elements()).toHaveLength(0);

		await rerender({ shows: [afters, berlin], nearest: true, empty });

		expect(page.getByRole('heading', { level: 3 }).elements()).toHaveLength(0);
		await expect.element(page.getByText('Sat 7 Nov')).toHaveAttribute('datetime', berlin.startsAt);
	});

	it('names the year of a night in another year, under its heading and on its row', async () => {
		const january = listedEvent('3mjan', { name: 'January', startsAt: '2027-01-08T23:00:00+01:00' });

		const { rerender } = await render(ShowList, { shows: [january], empty });

		await expect.element(page.getByRole('heading', { level: 3, name: '8 Friday January 2027' })).toBeInTheDocument();

		await rerender({ shows: [january], nearest: true, empty });

		await expect.element(page.getByText('Fri 8 Jan 2027')).toHaveAttribute('datetime', january.startsAt);
	});

	it("gives the viewer's own show with no tickets just its edit link", async () => {
		await render(ShowList, { shows: [show], empty, editable: () => '/dashboard/shows/3s' });

		await expect
			.element(page.getByRole('link', { name: `Edit ${show.record.name}` }))
			.toHaveAttribute('href', '/dashboard/shows/3s');
		expect(page.getByRole('link', { name: 'Tickets' }).elements()).toHaveLength(0);
	});

	it('marks a cancelled event Cancelled, without its standing or tickets', async () => {
		await render(ShowList, {
			shows: [listedEvent('3mgone', { status: EVENT_STATUS.cancelled, tickets: 'https://tickets.example/x' })],
			empty
		});

		await expect.element(page.getByText('Cancelled')).toBeInTheDocument();
		expect(page.getByText('Waiting for the venue').elements()).toHaveLength(0);
		expect(page.getByRole('link', { name: 'Tickets' }).elements()).toHaveLength(0);
	});
});
