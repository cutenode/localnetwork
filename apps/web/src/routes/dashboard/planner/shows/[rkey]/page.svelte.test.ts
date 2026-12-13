import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { PerformerSummary } from '#lib/performers.ts';
import Page from './+page.svelte';

/** A listed DJ's card, by their profile. */
const dj = (handle: string, name: string, inquiries: boolean): PerformerSummary => ({
	uri: `at://did:plc:${handle}/computer.localnetwork.profile/self`,
	href: `/@${handle}.test`,
	name,
	avatarUrl: null,
	kind: 'Solo',
	place: 'Berlin, DE',
	distanceKm: null,
	genres: ['techno'],
	fee: '',
	inquiries
});

/** A DJ who takes inquiries. */
const neon = dj('neon', 'Neon Tide', true);

/** A DJ nobody can ask, since they don't take inquiries. */
const closed = dj('bloom', 'Static Bloom', false);

const show = {
	rkey: '3kshow',
	details: { title: 'Rooftop Rave' },
	lineup: [
		{ performer: neon.uri, status: 'considering' },
		{ performer: closed.uri, status: 'considering' }
	],
	createdAt: '2026-01-01T00:00:00Z'
};

const data = {
	viewer: null,
	pendingRequests: 0,
	unread: 0,
	waiting: 0,
	needs: [],
	access: Promise.resolve([]),
	projects: Promise.resolve([]),
	sections: Promise.resolve(null),
	performers: {
		[neon.uri]: { ...neon, inquiry: `performer=${encodeURIComponent(neon.uri)}` },
		[closed.uri]: { ...closed, inquiry: null }
	},
	saves: [],
	show,
	isNew: false,
	bookings: {}
};

it('links each lineup performer that can be contacted to an inquiry filled in from the show', async () => {
	await render(Page, { params: { rkey: '3kshow' }, data, form: null });

	await expect
		.element(page.getByRole('link', { name: 'Inquire with Neon Tide' }))
		.toHaveAttribute('href', `/dashboard/bookings/new?performer=${encodeURIComponent(neon.uri)}&show=3kshow`);
	await expect.element(page.getByRole('link', { name: 'Inquire with Static Bloom' })).not.toBeInTheDocument();
});

it('opens the booking a lineup performer was already asked through, instead of asking again', async () => {
	await render(Page, {
		params: { rkey: '3kshow' },
		data: { ...data, bookings: { [neon.uri]: '3kbooking' } },
		form: null
	});

	await expect
		.element(page.getByRole('link', { name: 'Booking with Neon Tide' }))
		.toHaveAttribute('href', '/dashboard/bookings/3kbooking');
	await expect.element(page.getByRole('link', { name: 'Inquire with Neon Tide' })).not.toBeInTheDocument();
});
