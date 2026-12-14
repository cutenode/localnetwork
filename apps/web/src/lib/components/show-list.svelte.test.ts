import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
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
			.toMatchTextContent(
				/Waiting for the venue\s*(\w{3} \d+ \w{3}, )?Tresor, Berlin, 23:00 to 06:00, 1\.5 km\s*Night Shift\s*Tickets/
			);
		await expect.element(row('New Year')).toMatchTextContent(/New Year\s*New date\s*Confirmed/);
		// A show names its performer, linking their page, and its venue, with no link of its own and no standing.
		await expect
			.element(row('Tidal Hours'))
			.toMatchTextContent(/Tidal Hours\s*(\w{3} \d+ \w{3}, )?Halle Nord, Berlin, 23:00\s*Neon Tide$/);
		await expect
			.element(row('Tidal Hours').getByRole('link', { name: 'Neon Tide' }))
			.toHaveAttribute('href', '/@neon.test');
		expect(row('Tidal Hours').getByRole('link', { name: 'Tidal Hours' }).elements()).toHaveLength(0);
	});

	it('groups shows soonest first under their nights, and gives each its own night when they are nearest first', async () => {
		const soon = listedEvent('3msoon', { name: 'Soon', startsAt: '2026-11-07T23:00:00+01:00' });
		const later = listedEvent('3mlater', { name: 'Later', startsAt: '2026-11-08T23:00:00+01:00' });

		const { rerender } = await render(ShowList, { shows: [soon, later], empty });

		await expect.element(page.getByRole('heading', { level: 3, name: '7 Saturday November' })).toBeInTheDocument();
		await expect.element(page.getByRole('heading', { level: 3, name: '8 Sunday November' })).toBeInTheDocument();
		expect(page.getByText('Sat 7 Nov').elements()).toHaveLength(0);

		await rerender({ shows: [later, soon], empty });

		expect(page.getByRole('heading', { level: 3 }).elements()).toHaveLength(0);
		await expect.element(page.getByText('Sat 7 Nov')).toHaveAttribute('datetime', soon.startsAt);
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
