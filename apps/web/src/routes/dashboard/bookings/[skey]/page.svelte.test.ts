import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { listen, readThrough } from '#lib/testing/spoken.ts';
import type { BookingEventView, BookingShowLinks, BookingThreadView, Viewer } from '#lib/types.ts';
import Page from './+page.svelte';
import type { PageProps } from './$types';

const viewer = (did: string): Viewer => ({
	did,
	handle: null,
	roles: [],
	isAdmin: false,
	isStaff: false,
	spacesCapable: true
});

const SPACE = 'at:space/did:plc:root/computer.localnetwork.space.booking/3kaaaaaaaaaaa';

const thread = (status: string): BookingThreadView => ({
	space: SPACE,
	skey: '3kaaaaaaaaaaa',
	status,
	title: 'Closing Night',
	showDate: null,
	performer: {
		uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
		kind: 'dj',
		name: 'Neon Tide',
		href: '/@neon.test',
		avatarUrl: null
	},
	promoter: { did: 'did:plc:pat', handle: 'pat.test' },
	participants: [
		{ did: 'did:plc:pat', handle: 'pat.test', role: 'promoter' },
		{ did: 'did:plc:neon', handle: 'neon.test', role: 'performer' },
		{ did: 'did:plc:cass', handle: 'cass.test', role: 'manager' }
	],
	lastAuthor: 'did:plc:pat',
	lastActivityAt: '2026-10-01T00:00:00Z',
	createdAt: '2026-10-01T00:00:00Z'
});

const event = (did: string, kind: BookingEventView['kind'], text: string): BookingEventView => ({
	uri: `${SPACE}/${did}/${text}`,
	kind,
	author: { did, handle: null },
	createdAt: '2026-10-01T00:00:00Z',
	text,
	...(kind === 'inquiry' && { show: { title: 'Closing Night', venue: 'Kantine' } })
});

const inquiry = event('did:plc:pat', 'inquiry', 'Free in December?');

const unlinked: BookingShowLinks = { plannerShow: null, announcedShow: null };

const data = (
	did: string,
	status = 'open',
	events = [inquiry],
	overrides: Partial<PageProps['data']> = {}
): PageProps['data'] => ({
	viewer: viewer(did),
	pendingRequests: 0,
	unread: 0,
	waiting: 0,
	needs: [],
	access: Promise.resolve([]),
	sections: Promise.resolve(null),
	thread: { ...thread(status), performer: null },
	performer: thread(status).performer,
	events,
	links: unlinked,
	receipts: [],
	...overrides
});

const open = (did: string, status = 'open', events = [inquiry], overrides: Partial<PageProps['data']> = {}) =>
	render(Page, { params: { skey: '3kaaaaaaaaaaa' }, data: data(did, status, events, overrides), form: null });

describe('booking thread status', () => {
	it("gives the DJ's managers their own moves, and asks before a settling one", async () => {
		await open('did:plc:cass');

		for (const name of ['Negotiate', 'Confirm booking', 'Decline'])
			await expect.element(page.getByRole('button', { name, exact: true })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Withdraw inquiry' })).not.toBeInTheDocument();

		await page.getByRole('button', { name: 'Decline', exact: true }).click();
		await expect.element(page.getByText(/Decline this inquiry\?/)).toBeInTheDocument();
		await expect
			.element(page.getByRole('button', { name: 'Decline', exact: true }))
			.toHaveAttribute('value', 'declined');
		await page.getByRole('button', { name: 'Back' }).click();
		await expect.element(page.getByRole('button', { name: 'Negotiate' })).toBeInTheDocument();
	});

	it('lets the promoter withdraw, and confirm only once the DJ has answered', async () => {
		const { rerender } = await open('did:plc:pat');

		await expect.element(page.getByRole('button', { name: 'Withdraw inquiry' })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Confirm booking' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Decline' })).not.toBeInTheDocument();

		await rerender({
			data: data('did:plc:pat', 'open', [inquiry, event('did:plc:neon', 'message', 'Yes, works for me')])
		});
		await expect.element(page.getByRole('button', { name: 'Confirm booking' })).toBeInTheDocument();
	});

	it('offers nothing once a booking is settled, and keeps the thread address out of sight', async () => {
		await open('did:plc:neon', 'declined');

		await expect.element(page.getByText('Declined', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Confirm booking' })).not.toBeInTheDocument();
		await expect.element(page.getByText(/at:\/\//)).not.toBeInTheDocument();
	});

	it('lets the DJ announce a confirmed booking or call it off, and their manager only call it off', async () => {
		const { rerender } = await open('did:plc:neon', 'confirmed');

		await expect
			.element(page.getByRole('link', { name: 'Announce this show' }))
			.toHaveAttribute('href', '/dashboard/shows/new?booking=3kaaaaaaaaaaa');
		await expect.element(page.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();

		await rerender({ data: data('did:plc:cass', 'confirmed') });
		await expect.element(page.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Announce this show' })).not.toBeInTheDocument();
	});

	it('takes the move back to the buttons after Back, and keeps the confirm step for one that settles', async () => {
		await open('did:plc:pat', 'negotiating');

		await page.getByRole('button', { name: 'Withdraw inquiry' }).click();
		await expect.element(page.getByText(/Withdraw this inquiry\?/)).toHaveFocus();
		await expect.element(page.getByLabelText('Note')).toBeInTheDocument();
		await page.getByRole('button', { name: 'Back' }).click();
		await expect.element(page.getByRole('heading', { name: 'Status' })).toHaveFocus();
		await expect.element(page.getByText(/Withdraw this inquiry\?/)).not.toBeInTheDocument();
	});

	it('names a cancelled inquiry nobody confirmed as withdrawn', async () => {
		await open('did:plc:neon', 'cancelled', [inquiry, { ...event('did:plc:pat', 'status', ''), status: 'cancelled' }]);

		await expect.element(page.getByText('Withdrawn', { exact: true })).toBeInTheDocument();
	});

	it('keeps Cancelled for a booking that was confirmed', async () => {
		await open('did:plc:neon', 'cancelled', [
			inquiry,
			{ ...event('did:plc:neon', 'status', ''), status: 'confirmed' },
			{ ...event('did:plc:pat', 'status', 'x'), status: 'cancelled' }
		]);

		await expect.element(page.getByText('Cancelled', { exact: true })).toBeInTheDocument();
	});

	it('marks a date that went by', async () => {
		const past = { ...thread('negotiating'), performer: null, showDate: '2020-08-01' };

		await open('did:plc:neon', 'negotiating', [inquiry], { thread: past });

		await expect.element(page.getByText('Date passed')).toBeInTheDocument();
	});
});

describe('whose turn and who wrote', () => {
	it('says whose turn it is', async () => {
		await open('did:plc:neon');
		await expect.element(page.getByText('Your turn')).toBeInTheDocument();
	});

	it('tells a promoter they wait on the DJ by name, and shows the DJ speaking as their page', async () => {
		const reply = {
			...event('did:plc:neon', 'message', 'Works for me'),
			author: { did: 'did:plc:neon', handle: 'neon.test' }
		};

		await open('did:plc:pat', 'negotiating', [inquiry, reply], {
			thread: { ...thread('negotiating'), performer: null, lastAuthor: 'did:plc:pat' }
		});

		await expect.element(page.getByText(/Waiting on\s+Neon Tide/)).toBeInTheDocument();
		await expect.element(page.getByText('Works for me')).toBeInTheDocument();
		await expect.element(page.getByText(/neon\.test/)).not.toBeInTheDocument();
	});

	it("doesn't wait on the directory for the page, and can do without it", async () => {
		const { rerender } = await open('did:plc:pat', 'open', [inquiry], { performer: new Promise<never>(() => {}) });

		await expect.element(page.getByRole('heading', { level: 1, name: 'Closing Night' })).toBeVisible();
		await expect.element(page.getByText('Free in December?')).toBeVisible();
		await rerender({ data: data('did:plc:pat', 'open', [inquiry], { performer: null }) });
		await expect.element(page.getByText(/You and\s+the act/)).toBeInTheDocument();
	});

	it('holds the announce button until the DJ is known', async () => {
		await open('did:plc:neon', 'confirmed', [inquiry], { performer: null });

		await expect.element(page.getByRole('link', { name: 'Announce this show' })).not.toBeInTheDocument();
	});
});

describe('booking thread shows', () => {
	const linked: BookingShowLinks = { plannerShow: '3kplanned', announcedShow: { did: 'did:plc:neon', rkey: '3kshow' } };

	it('links the promoter to the planner show it came from and the show announced from it', async () => {
		await open('did:plc:pat', 'confirmed', [inquiry], { links: linked });

		await expect
			.element(page.getByRole('link', { name: 'In your planner' }))
			.toHaveAttribute('href', '/dashboard/planner/shows/3kplanned');
		await expect
			.element(page.getByRole('link', { name: 'Announced show' }))
			.toHaveAttribute('href', '/@neon.test#shows');
	});

	it('sends whoever announced the show to edit it, and offers no second announcement', async () => {
		await open('did:plc:neon', 'confirmed', [inquiry], { links: { ...linked, plannerShow: null } });

		await expect
			.element(page.getByRole('link', { name: 'Announced show' }))
			.toHaveAttribute('href', '/dashboard/shows/3kshow');
		await expect.element(page.getByRole('link', { name: 'In your planner' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Announce this show' })).not.toBeInTheDocument();
	});
});

describe('a thread with a listed DJ', () => {
	const MARA = 'did:plc:mara';

	const mara = {
		uri: `at://${MARA}/computer.localnetwork.profile/self`,
		kind: 'dj' as const,
		name: 'Mara',
		href: '/@mara.test',
		avatarUrl: null
	};

	const withDj = (status: string, lastAuthor = 'did:plc:pat') => ({
		thread: {
			...thread(status),
			performer: null,
			lastAuthor,
			participants: [
				{ did: 'did:plc:pat', handle: 'pat.test', role: 'promoter' as const },
				{ did: MARA, handle: 'mara.test', role: 'performer' as const }
			]
		},
		performer: mara
	});

	it('gives the DJ the moves and turn, and their own show to announce', async () => {
		const { rerender } = await open(MARA, 'open', [inquiry], withDj('open'));

		await expect.element(page.getByText('Your turn')).toBeInTheDocument();

		for (const name of ['Negotiate', 'Confirm booking', 'Decline'])
			await expect.element(page.getByRole('button', { name, exact: true })).toBeInTheDocument();

		await rerender({ data: data(MARA, 'confirmed', [inquiry], withDj('confirmed', MARA)) });
		await expect.element(page.getByRole('button', { name: 'Cancel booking' })).toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Announce this show' }))
			.toHaveAttribute('href', '/dashboard/shows/new?booking=3kaaaaaaaaaaa');
	});

	it("links the promoter to the DJ's page, and lets them confirm once the DJ has answered", async () => {
		const answer = { ...event(MARA, 'message', 'Yes'), author: { did: MARA, handle: 'mara.test' } };

		await open('did:plc:pat', 'open', [inquiry, answer], withDj('open', MARA));

		await expect.element(page.getByRole('link', { name: 'Mara', exact: true })).toHaveAttribute('href', '/@mara.test');
		await expect.element(page.getByRole('button', { name: 'Confirm booking' })).toBeInTheDocument();
		await expect.element(page.getByText(/mara\.test/)).not.toBeInTheDocument();
	});
});

describe('a staff read', () => {
	const read = { staff: { did: 'did:plc:mod', handle: 'mod.test' }, at: '2026-10-02T09:15:00Z' };

	it('lets staff read the thread with no reply form or moves, and lists their read', async () => {
		await open('did:plc:mod', 'negotiating', [inquiry], { receipts: [read] });

		await expect.element(page.getByText("You're reading this as staff.")).toBeInTheDocument();
		expect(page.getByRole('textbox', { name: 'Message' }).elements()).toHaveLength(0);
		expect(page.getByRole('button').elements()).toHaveLength(0);
		await expect
			.element(page.getByRole('listitem').filter({ hasText: 'mod.test' }))
			.toMatchTextContent(/@mod\.test · Oct 2, 2026/);
	});

	it('shows each staff read to both sides, and that there are none', async () => {
		const { rerender } = await open('did:plc:pat', 'open', [inquiry], { receipts: [read] });

		await expect
			.element(page.getByText(/and staff can read this\. Both sides see when staff do\./))
			.toBeInTheDocument();
		await expect.element(page.getByRole('listitem').filter({ hasText: 'mod.test' })).toBeInTheDocument();
		await expect.element(page.getByRole('textbox', { name: 'Message' })).toBeInTheDocument();

		await rerender({ data: data('did:plc:neon', 'open', [inquiry], { receipts: [read] }) });
		await expect.element(page.getByRole('listitem').filter({ hasText: 'mod.test' })).toBeInTheDocument();

		await rerender({ data: data('did:plc:neon') });
		await expect.element(page.getByText('No staff have read this.')).toBeInTheDocument();
	});
});

describe('read by a screen reader', () => {
	it('reads the question a settling move asks, then its choice, and goes back to Status', async () => {
		const { container } = await open('did:plc:cass');

		const heard = await listen(container, async (reader) => {
			await page.getByRole('button', { name: 'Confirm booking', exact: true }).click();
			await expect.element(page.getByText(/Confirm this booking\?/)).toHaveFocus();

			// The reader names a focused paragraph without its text (no name from content), where VoiceOver and NVDA read it: the text is the next item.
			for (let item = 0; item < 4; item++) await reader.next();

			await page.getByRole('button', { name: 'Back' }).click();
			await expect.element(page.getByRole('heading', { name: 'Status' })).toHaveFocus();
		});

		expect(heard).toEqual([
			'button, Confirm booking',
			'paragraph',
			'Confirm this booking? Both sides will see it as booked.',
			'end of paragraph',
			'button, Confirm booking, confirmed',
			'button, Back',
			'heading, Status, level 2'
		]);
	});

	it('names the reply box, which is required, though its label is only for screen readers', async () => {
		await open('did:plc:cass');
		const reply = page.getByRole('textbox', { name: 'Message' }).element().closest('form');

		expect(await readThrough(reply!)).toEqual([
			'form',
			'Message',
			'textbox, Message, placeholder Write a message…, required',
			'button, Send',
			'end of form'
		]);
	});
});
