import { page } from 'vitest/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { FindDjsStanding } from '#lib/find-djs.ts';
import { emWidth } from '#lib/og/fit.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { NEON, neonProfile } from '#lib/testing/profiles.ts';
import type { ProfileEditMode } from '#lib/server/profile-editor.ts';
import type { Viewer } from '#lib/types.ts';
import { load } from './+page.ts';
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

// The editor's code, which the bar's menu loads with `import()`, loaded with this file so a cold load of it stays out of
// each test's time limit.
await import('#lib/components/edit/editor.ts');

const profile = neonProfile({ basics: { name: 'Neon Tide' }, performer: { tagline: 'Rolling techno' } });

const bar = () => page.getByRole('region', { name: 'Edit this page' });

/** Opens the edit bar's menu, where a DJ's standing in Find DJs is. */
const openMenu = () => bar().getByRole('button', { name: 'More for this page' }).click();

/** What the editor's fields start from: Neon's profile, a DJ's. */
const editor: NonNullable<ProfileEditMode['editor']> = {
	values: { name: 'Neon Tide', tagline: 'Rolling techno' },
	pronouns: '',
	pronounsEdit: null,
	sectionsOn: { performer: true, promoter: false },
	geocoder: false,
	sets: Promise.resolve([])
};

/** What `/api/find-djs` answers with, and every address the page fetched. */
function serveStanding(answer: () => Response) {
	const fetched: string[] = [];

	vi.stubGlobal('fetch', async (url: string) => {
		fetched.push(url);

		return url === '/api/find-djs' ? answer() : new Response(null, { status: 404 });
	});

	return fetched;
}

afterEach(() => vi.unstubAllGlobals());

/**
 * Neon's own page, a DJ, with the editor open when `editing` (its fields starting from `fields`), the result of a form
 * posted to it, and where they stand with Find DJs (not listed, by default; null for someone who isn't a DJ). Editing
 * loads that standing with the page; viewing, `/api/find-djs` answers with it when the menu asks.
 */
const open = async (
	editing: boolean,
	form: { error: string; values?: Record<string, string>; reauth: boolean } | null = null,
	fields: Partial<NonNullable<ProfileEditMode['editor']>> = {},
	standing: FindDjsStanding | null = { listedAt: null, request: null }
) => {
	const fetched = serveStanding(() => Response.json(standing));
	await render(Page, {
		params: { handle: 'neon.test' },
		data: {
			viewer: owner,
			pendingRequests: 0,
			profile,
			name: 'Neon Tide',
			nameEm: emWidth('Neon Tide'),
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
			listable: standing !== null,
			findDjs: editing ? standing : null,
			editor: editing ? { ...editor, ...fields } : null,
			Editor: ProfileEditor
		},
		form
	});

	return { fetched };
};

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

it("asks to be listed in Find DJs from the bar's menu, in a form of its own the profile's form doesn't send", async () => {
	await open(true);
	await openMenu();

	const note = bar().getByRole('textbox', { name: 'Note to staff (optional)' }).element();
	const ask = bar().getByRole('button', { name: 'Ask to be listed' }).element();

	const listing = document.querySelector<HTMLFormElement>('form[action="?/requestListing"]')!;
	const editForm = document.querySelector<HTMLFormElement>('form[action="?/save"]')!;

	expect([...listing.elements]).toEqual([note, ask]);
	expect([...editForm.elements]).not.toContain(note);
	expect(new FormData(editForm).has('message')).toBe(false);
});

it('edits the alias beside the name, only while the DJ section is on', async () => {
	await open(true, null, { values: { ...editor.values, alias: 'Zephyr' } });

	const alias = page.getByRole('textbox', { name: 'Alias (optional)' });
	await expect.element(alias).toHaveValue('Zephyr');
	await expect.element(alias).toHaveAccessibleDescription("Shows in place of your name wherever you're billed.");

	await page.getByRole('checkbox', { name: 'I play out as a DJ' }).click();

	await expect.element(alias).not.toBeInTheDocument();
});

it('says that turning a section off deletes it, once the box is unticked', async () => {
	await open(true);

	await page.getByRole('checkbox', { name: 'I play out as a DJ' }).click();

	await expect.element(page.getByText("Saving deletes what's in your DJ section.")).toBeInTheDocument();
	await expect.element(page.getByRole('checkbox', { name: 'Take inquiries' })).not.toBeInTheDocument();
});

it("shows a refused request to be listed beside it in the menu, not as the bar's status", async () => {
	await open(true, { error: 'Set up your profile first', reauth: false });
	await openMenu();

	await expect.element(bar().getByText('Set up your profile first')).toBeVisible();
	await expect.element(bar().getByRole('status')).toHaveTextContent('Editing Nothing changed yet');
});

it('asks where they stand only once the menu opens while viewing the page, then asks to be listed from it', async () => {
	const { fetched } = await open(
		false,
		null,
		{},
		{ listedAt: null, request: { repoDid: 'did:plc:root', rkey: '3kask', status: 'pending' } }
	);

	await expect.element(page.getByRole('link', { name: 'Edit', exact: true })).toBeVisible();
	expect(fetched).toEqual([]);

	await openMenu();

	await expect.element(bar().getByRole('link', { name: 'See your request' })).toBeVisible();
	expect(fetched).toEqual(['/api/find-djs']);
});

it("says when it couldn't check Find DJs, and asks again when the menu opens again", async () => {
	await open(false);
	serveStanding(() => new Response(null, { status: 502 }));
	await openMenu();

	await expect.element(bar().getByText("Couldn't check. Reopen to try again")).toBeVisible();

	serveStanding(() => Response.json({ listedAt: null, request: null }));
	await openMenu();
	await openMenu();

	await expect.element(bar().getByRole('button', { name: 'Ask to be listed' })).toBeVisible();
});

it("has nothing on Find DJs for someone who isn't a DJ, and doesn't ask", async () => {
	const { fetched } = await open(false, null, {}, null);
	await openMenu();

	await expect.element(bar().getByText('Shows to')).toBeVisible();
	expect(bar().getByText('Find DJs').query()).toBeNull();
	expect(document.querySelector('form[action="?/requestListing"]')).toBeNull();
	expect(fetched).toEqual([]);
});

it('opens a save refused without scripts with what was typed, and why in the bar', async () => {
	await open(true, { error: 'Add your name', values: { name: '', bio: 'Rolling techno' }, reauth: false });

	await expect.element(page.getByRole('region', { name: 'Edit this page' })).toMatchTextContent('Add your name');
	await expect.element(page.getByRole('textbox', { name: 'Bio' })).toHaveValue('Rolling techno');
});

it('says when staff list them, and asks before changing their Bluesky pronouns', async () => {
	await open(
		true,
		null,
		{ pronouns: 'they/them', pronounsEdit: 'allow' },
		{ listedAt: '2026-10-30T00:00:00Z', request: null }
	);
	await openMenu();

	await expect.element(bar().getByText('Listed', { exact: true })).toBeVisible();
	expect(bar().getByRole('button', { name: 'Ask to be listed' }).query()).toBeNull();
	await expect.element(page.getByText('they/them')).toBeInTheDocument();
	const allow = document.querySelector<HTMLFormElement>('form[action="?/allowPronouns"]')!;
	expect([...allow.elements]).toEqual([page.getByRole('button', { name: 'Edit pronouns' }).element()]);
});

it('links to their request to be listed, and changes their pronouns in place once they allowed it', async () => {
	await open(
		true,
		null,
		{ pronounsEdit: 'field', values: { ...editor.values, pronouns: 'they/them' } },
		{ listedAt: null, request: { repoDid: 'did:plc:root', rkey: '3kask', status: 'pending' } }
	);
	await openMenu();

	await expect
		.element(bar().getByRole('link', { name: 'See your request' }))
		.toHaveAttribute('href', '/dashboard/account/requests/did:plc:root/3kask');
	await expect.element(page.getByRole('textbox', { name: 'Pronouns (optional)' })).toHaveValue('they/them');
});

it('says pronouns change on Bluesky without a profile there to change from here', async () => {
	await open(true);

	await expect.element(page.getByText('No pronouns set')).toBeInTheDocument();
	await expect.element(page.getByText('Change them on Bluesky')).toBeInTheDocument();
});

it('loads the editor for the person the page is about, and for nobody else', async () => {
	const loaded = async (data: { role?: 'owner' }) =>
		// SAFETY: the universal load reads only `data`, which SvelteKit hands it from the server load.
		(await load({ data } as Parameters<typeof load>[0])) as { Editor: unknown };

	expect((await loaded({ role: 'owner' })).Editor).toBe(ProfileEditor);
	expect((await loaded({})).Editor).toBeNull();
});
