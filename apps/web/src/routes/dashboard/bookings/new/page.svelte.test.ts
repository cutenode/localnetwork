import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { draftKey } from '#lib/form-draft.page-only.svelte.ts';
import { inquiryDefaults, inquiryValues } from '#lib/shows.ts';
import { stubFormAction } from '#lib/testing/form-action.ts';
import { listen, readThrough } from '#lib/testing/spoken.ts';
import type { Viewer } from '#lib/types.ts';
import Page from './+page.svelte';

/** The DJ Neon Tide, as the form shows who the inquiry goes to. */
const neonTide = {
	uri: 'at://did:plc:tide/computer.localnetwork.profile/self',
	name: 'Neon Tide',
	avatarUrl: null,
	place: 'Berlin, DE',
	href: '/@tide.test'
};

const viewer: Viewer = {
	did: 'did:plc:pat',
	handle: 'pat.test',
	roles: [],
	isAdmin: false,
	isStaff: false,
	spacesCapable: true
};

const fromShow = {
	viewer,
	pendingRequests: 0,
	unread: 0,
	waiting: 0,
	needs: [],
	access: Promise.resolve([]),
	sections: Promise.resolve(null),
	to: neonTide,
	promoting: true,
	values: inquiryValues({ title: 'Rooftop Rave', date: '2026-12-12T23:30:00.000Z', venue: 'The Lot', capacity: 300 }),
	show: { rkey: '3kshow', title: 'Rooftop Rave' },
	asks: [],
	geocoder: false
};

const sendButton = () => page.getByRole('button', { name: 'Send inquiry' }).element();

const posted = () => new FormData(sendButton().closest('form')!);

const KEY = draftKey(viewer, `inquiry:${neonTide.uri}:3kshow`)!;

afterEach(() => localStorage.removeItem(KEY));

it("starts from the planner show's details and links back to it", async () => {
	await render(Page, { params: {}, data: fromShow, form: null });

	await expect
		.element(page.getByRole('link', { name: 'Rooftop Rave' }))
		.toHaveAttribute('href', '/dashboard/planner/shows/3kshow');
	expect(Object.fromEntries(posted())).toMatchObject({
		title: 'Rooftop Rave',
		date: '2026-12-12',
		time: '23:30',
		venue: 'The Lot',
		capacity: '300',
		currency: 'USD'
	});
});

it('brings back an unsent inquiry to the same performer from the same show', async () => {
	const first = await render(Page, { params: {}, data: fromShow, form: null });

	await page.getByLabelText('Message').fill('Would you close our rooftop night?');
	await page.getByLabelText('Venue').fill('The Roof');
	await expect.poll(() => localStorage.getItem(KEY)).toContain('The Roof');
	await first.unmount();

	await render(Page, { params: {}, data: fromShow, form: null });
	await expect.element(page.getByLabelText('Message')).toHaveValue('Would you close our rooftop night?');
	await expect.element(page.getByLabelText('Venue')).toHaveValue('The Roof');
	await expect.element(page.getByText(/Your unsent changes from .* are back\./)).toBeInTheDocument();
});

it('opens without a planner show, with only the defaults', async () => {
	await render(Page, { params: {}, data: { ...fromShow, values: inquiryDefaults, show: null }, form: null });

	await expect.element(page.getByText(/in your planner/)).not.toBeInTheDocument();
	expect(Object.fromEntries(posted())).toMatchObject({ title: '', time: '22:00', currency: 'USD' });
});

it('shows what the performer asks for beside the budget, and leaves the venue city optional', async () => {
	await render(Page, {
		params: {},
		data: { ...fromShow, values: inquiryDefaults, show: null, asks: ['Fee: Established.', 'Slots: Peak time.'] },
		form: null
	});

	await expect
		.element(page.getByLabelText('Budget'))
		.toHaveAccessibleDescription('Fee: Established. Slots: Peak time.');
	await expect.element(page.getByLabelText('City')).not.toBeRequired();
});

it('keeps the venue city after a failed send, with nothing beside the budget for a performer that asks nothing', async () => {
	await render(Page, {
		params: {},
		data: { ...fromShow, values: inquiryDefaults, show: null },
		form: {
			error: 'Give the show a name',
			values: { ...inquiryDefaults, city: 'Leipzig', country: 'DE' },
			reauth: false
		}
	});

	await expect.element(page.getByLabelText('City')).toHaveValue('Leipzig');
	await expect.element(page.getByLabelText('Budget')).not.toHaveAttribute('aria-describedby');
});

it('tells a promoter writing to a listed DJ that the thread is with them, and goes back to their profile', async () => {
	const dj = {
		uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
		name: 'Neon',
		avatarUrl: null,
		place: null,
		href: '/@neon.test'
	};

	await render(Page, { params: {}, data: { ...fromShow, to: dj, values: inquiryDefaults, show: null }, form: null });

	await expect.element(page.getByRole('heading', { level: 1, name: 'Inquire with Neon' })).toBeInTheDocument();
	await expect.element(page.getByText('This opens a private thread with Neon.', { exact: false })).toBeInTheDocument();
	await expect.element(page.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/@neon.test');
});

it('shows someone who does not promote how to turn it on, instead of the form', async () => {
	await render(Page, { params: {}, data: { ...fromShow, promoting: false, show: null }, form: null });

	await expect.element(page.getByText('Only promoters send inquiries')).toBeInTheDocument();
	await expect
		.element(page.getByRole('link', { name: 'Edit your profile' }))
		.toHaveAttribute('href', '/@me?edit#section-promoter');
	await expect.element(page.getByRole('button', { name: 'Send inquiry' })).not.toBeInTheDocument();
});

describe('read by a screen reader', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		localStorage.removeItem(draftKey(viewer, `inquiry:${neonTide.uri}:`)!);
	});

	const blank = { ...fromShow, values: inquiryDefaults, show: null, asks: ['Fee: Established.'] };

	it('reads each field by its label, the show name and message as required, and what the performer asks with the budget', async () => {
		await render(Page, { params: {}, data: blank, form: null });

		expect(await readThrough(sendButton().closest('form')!)).toEqual([
			'form',
			'Show name',
			'textbox, Show name, placeholder Saturday Social at The Lot, required',
			// The reader has no role for date and time fields, so it says their label and value alone.
			'Date',
			'Date',
			'Set time',
			'Set time, 22:00',
			'Set length (min)',
			'spinbutton, Set length (min), max value 720, min value 15',
			'Venue',
			'textbox, Venue',
			'Capacity',
			'spinbutton, Capacity, min value 1',
			'City',
			'textbox, City',
			'Region / state',
			'textbox, Region / state',
			'Country',
			'textbox, Country, placeholder US',
			'paragraph',
			"Pick the venue's city from the search, so a confirmed booking can be announced with it.",
			'end of paragraph',
			'Budget',
			'spinbutton, Budget, Fee: Established., min value 0',
			'Currency',
			'textbox, Currency, USD',
			'Tier',
			'combobox, Tier, has popup listbox, not expanded',
			'option, Not set, not selected, position 1, set size 5',
			'option, Community, community, not selected, position 2, set size 5',
			'option, Emerging, emerging, not selected, position 3, set size 5',
			'option, Established, established, not selected, position 4, set size 5',
			'option, Headliner, headliner, not selected, position 5, set size 5',
			'end of combobox, Tier, has popup listbox, not expanded',
			'Slot',
			'combobox, Slot, has popup listbox, not expanded',
			'option, Not set, not selected, position 1, set size 10',
			'option, Opener, opener, not selected, position 2, set size 10',
			'option, Warm-up, warmup, not selected, position 3, set size 10',
			'option, Peak time, peak, not selected, position 4, set size 10',
			'option, Closing, closing, not selected, position 5, set size 10',
			'option, All night long, allNight, not selected, position 6, set size 10',
			'option, B2B, b2b, not selected, position 7, set size 10',
			'option, Daytime / day party, daytime, not selected, position 8, set size 10',
			'option, Afterhours, afterhours, not selected, position 9, set size 10',
			'option, Live set, liveSet, not selected, position 10, set size 10',
			'end of combobox, Slot, has popup listbox, not expanded',
			'paragraph',
			'Fee: Established.',
			'end of paragraph',
			'Sound of the night',
			'combobox, Sound of the night, 0 of 12. Pick a suggestion or add your own., has popup listbox, not expanded, autocomplete in list, 1 control, not invalid',
			// The suggestions' count, then the hint, then what was added or removed: both live regions are empty until then.
			'status',
			'paragraph',
			'0 of 12. Pick a suggestion or add your own.',
			'end of paragraph',
			'status',
			'Message',
			"textbox, Message, placeholder Tell them about the night, the crowd, and what you'd like from them., required",
			'link, Cancel',
			'button, Send inquiry',
			'end of form'
		]);
	});

	it('takes a refused send to the field it names, and reads the reason there', async () => {
		const action = stubFormAction();

		const { container } = await render(Page, {
			params: {},
			data: blank,
			form: {
				error: 'Give the show a name',
				field: { name: 'title', row: 0 },
				values: inquiryDefaults,
				reauth: false
			}
		});

		await page.getByLabelText('Show name').fill('?');
		await page.getByLabelText('Message').fill('Would you close our rooftop night?');

		const heard = await listen(container, async () => {
			await page.getByRole('button', { name: 'Send inquiry' }).click();
			await expect.poll(() => action.sent.length).toBe(1);
			action.answer();
			await expect.element(page.getByLabelText('Show name')).toHaveFocus();
		});

		expect(heard).toEqual(['button, Send inquiry', 'textbox, Show name, ?, Give the show a name, invalid, required']);
	});
});
