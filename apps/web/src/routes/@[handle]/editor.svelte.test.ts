import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { NEON, neonProfile } from '#lib/testing/profiles.ts';
import type { Viewer } from '#lib/types.ts';
import Page from './+page.svelte';
import ProfileEditor from './ProfileEditor.svelte';

const owner: Viewer = {
	did: NEON,
	handle: 'neon.test',
	roles: [],
	isAdmin: false,
	isStaff: false,
	spacesCapable: true
};

const profile = neonProfile({ basics: { name: 'Neon Tide' }, performer: { tagline: 'Rolling techno' } });

/** What the editor's fields start from: Neon's profile, a DJ's, not yet listed in Find DJs. */
const editor = {
	values: { name: 'Neon Tide', tagline: 'Rolling techno' },
	pronouns: '',
	pronounsEdit: null,
	sectionsOn: { performer: true, promoter: false },
	listing: null,
	listRequest: null,
	geocoder: false,
	sets: Promise.resolve([])
};

/** Neon's own page, a DJ Find DJs lists, with the editor open when `editing`, and the result of a form posted to it. */
const open = (
	editing: boolean,
	form: { error: string; values?: Record<string, string>; reauth: boolean } | null = null
) =>
	render(Page, {
		params: { handle: 'neon.test' },
		data: {
			viewer: owner,
			pendingRequests: 0,
			profile,
			name: 'Neon Tide',
			pronouns: null,
			account: { did: NEON, handle: 'neon.test' },
			bookable: true,
			meta: PAGE_META,
			dj: Promise.resolve([]),
			sets: undefined,
			pressKits: Promise.resolve([]),
			shows: Promise.resolve([]),
			follow: undefined,
			saved: null,
			subject: { kind: 'profile', uri: profile.uri },
			can: ['page.edit'],
			role: 'owner',
			editing,
			version: profile.cid,
			signedOut: false,
			editor: editing ? editor : null,
			Editor: ProfileEditor
		},
		form
	});

it('gives its owner Edit in place of Manage, and shows them their page as someone signed out sees it', async () => {
	await open(false);

	await expect
		.element(page.getByRole('link', { name: 'Edit', exact: true }))
		.toHaveAttribute('href', expect.stringMatching(/\?edit$/));
	expect(page.getByRole('link', { name: 'Manage' }).query()).toBeNull();
	expect(page.getByRole('link', { name: 'Sign in to book' }).query()).toBeNull();

	await page.getByRole('button', { name: 'View as visitor' }).click();

	await expect.element(page.getByRole('link', { name: 'Sign in to book' })).toBeInTheDocument();
	await expect
		.element(page.getByRole('link', { name: /^Follow/ }))
		.toHaveAttribute('href', '/login?next=%2F%40neon.test%23follow');
	await expect.element(page.getByText('Viewing as a visitor')).toBeInTheDocument();
});

it('puts every part of the profile in place as its field, in one form that saves to the page', async () => {
	await open(true);

	const name = page.getByRole('textbox', { name: 'Name (required)' });
	await expect.element(name).toHaveValue('Neon Tide');
	expect(name.element().closest('form')?.getAttribute('action')).toBe('?/save');
	await expect.element(page.getByRole('textbox', { name: 'Bio' })).toHaveValue('');
	await expect.element(page.getByRole('checkbox', { name: 'I play out as a DJ' })).toBeChecked();
	await expect.element(page.getByRole('checkbox', { name: 'Take inquiries' })).not.toBeChecked();
	await expect.element(page.getByRole('heading', { name: 'Where' })).toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'Links' })).toBeInTheDocument();
});

it("asks to be listed in Find DJs from a form of its own, which the profile's form doesn't send", async () => {
	await open(true);

	const note = page.getByRole('textbox', { name: 'Note to staff (optional)' }).element();
	const ask = page.getByRole('button', { name: 'Ask to be listed' }).element();

	const listing = document.querySelector<HTMLFormElement>('form[action="?/requestListing"]')!;
	const editForm = document.querySelector<HTMLFormElement>('form[action="?/save"]')!;

	expect([...listing.elements]).toEqual([note, ask]);
	expect([...editForm.elements]).not.toContain(note);
	expect(new FormData(editForm).has('message')).toBe(false);
});

it('says that turning a section off deletes it, once the box is unticked', async () => {
	await open(true);

	await page.getByRole('checkbox', { name: 'I play out as a DJ' }).click();

	await expect.element(page.getByText("Saving deletes what's in your DJ section.")).toBeInTheDocument();
	await expect.element(page.getByRole('checkbox', { name: 'Take inquiries' })).not.toBeInTheDocument();
});

it('shows a refused request to be listed in its card, not the bar', async () => {
	await open(true, { error: 'Set up your profile first', reauth: false });

	await expect.element(page.getByRole('region', { name: 'Find DJs' })).toMatchTextContent('Set up your profile first');
	await expect.element(page.getByRole('region', { name: 'Edit this page' })).toMatchTextContent('Nothing changed yet');
});

it('opens a save refused without scripts with what was typed, and why in the bar', async () => {
	await open(true, { error: 'Add your name', values: { name: '', bio: 'Rolling techno' }, reauth: false });

	await expect.element(page.getByRole('region', { name: 'Edit this page' })).toMatchTextContent('Add your name');
	await expect.element(page.getByRole('textbox', { name: 'Bio' })).toHaveValue('Rolling techno');
});
