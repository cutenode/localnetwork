import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EditRefusal } from '#lib/components/edit/types.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import type { MixEditMode } from '#lib/server/mix-editor.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { NEON } from '#lib/testing/profiles.ts';
import { load } from './+page.ts';
import Page from './+page.svelte';
import MixEditor from './MixEditor.svelte';

// The editor's code, which the bar loads with `import()`, loaded with this file so a cold load of it stays out of each
// test's time limit.
await import('#lib/components/edit/editor.ts');

const set = { uri: `at://${NEON}/computer.localnetwork.dj.set/3kset`, cid: 'bafylinked' };

/** Neon's first mix's page, as everyone sees it. */
const shown = {
	performer: { name: 'Neon Tide', href: '/@neon.test', avatarUrl: null },
	mix: { title: 'Tidal Hours', url: 'https://mixes.test/tidal', set },
	report: sampleReport,
	sets: Promise.resolve(new Map([[set.uri, { ...set, title: 'Closing', date: '2026-09-01', trackCount: 24 }]])),
	source: Promise.resolve(null),
	n: 1,
	meta: PAGE_META
};

/** What the page's load adds for Neon, with the editor open when `editing`. */
const owner = (editing: boolean): Partial<MixEditMode> => ({
	subject: { kind: 'profile', uri: `at://${NEON}/computer.localnetwork.profile/self#mix-1` },
	can: ['page.edit'],
	role: 'owner',
	editing,
	version: 'bafyprofile',
	signedOut: false,
	editor: editing
		? {
				values: {
					mixTitle: 'Tidal Hours',
					mixUrl: 'https://mixes.test/tidal',
					mixDuration: '62',
					mixYear: '',
					mixSet: `${set.uri} ${set.cid}`
				},
				sets: Promise.resolve([{ ...set, title: 'Closing', date: '2026-09-01', trackCount: 24 }])
			}
		: null
});

const open = (edit: Partial<MixEditMode>, form: EditRefusal | null = null) =>
	render(Page, {
		params: { handle: 'neon.test', n: '1' },
		data: { viewer: null, pendingRequests: 0, ...shown, ...edit, Editor: edit.role ? MixEditor : null },
		form
	});

/** What the universal load hands the page for `edit`. */
const loaded = async (edit: Partial<MixEditMode>) =>
	// SAFETY: the universal load reads only `data`, which SvelteKit hands it from the server load.
	(await load({ data: { ...shown, ...edit } } as Parameters<typeof load>[0])) as { Editor: unknown };

it('gives the DJ Edit on their mix, and nobody else', async () => {
	expect((await loaded(owner(false))).Editor).toBe(MixEditor);
	expect((await loaded({})).Editor).toBeNull();

	const screen = await open(owner(false));

	await expect
		.element(page.getByRole('link', { name: 'Edit', exact: true }))
		.toHaveAttribute('href', expect.stringMatching(/\?edit$/));
	await screen.unmount();

	await open({});

	await expect.element(page.getByRole('heading', { level: 1, name: 'Tidal Hours' })).toBeVisible();
	expect(page.getByRole('link', { name: 'Edit', exact: true }).query()).toBeNull();
	expect(page.getByRole('region', { name: 'Edit this page' }).query()).toBeNull();
});

it("puts the title in place and the mix's other fields under its summary, in the form that saves it", async () => {
	await open(owner(true));

	const title = page.getByRole('textbox', { name: 'Title' });
	await expect.element(title).toHaveValue('Tidal Hours');
	expect(title.element().closest('form')?.getAttribute('action')).toBe('?/save');
	await expect.element(page.getByRole('textbox', { name: 'Link' })).toHaveValue('https://mixes.test/tidal');
	await expect.element(page.getByRole('spinbutton', { name: 'Length (min)' })).toHaveValue(62);
	await expect.element(page.getByRole('spinbutton', { name: 'Year' })).toHaveValue(null);
	await expect.element(page.getByRole('combobox', { name: 'Set (optional):' })).toHaveDisplayValue(/^Closing/);
	// The tracklist stays as locallibrary made it.
	await expect.element(page.getByRole('heading', { name: 'Tracklist' })).toBeVisible();
});

it('says why a save was refused under the link, keeping what was typed', async () => {
	await open(owner(true), {
		error: 'Another of your mixes has this link',
		values: { mixTitle: 'Tidal Hours', mixUrl: 'https://mixes.test/other' },
		field: { name: 'mixUrl', row: 0 },
		reauth: false
	});

	const link = page.getByRole('textbox', { name: 'Link' });
	await expect.element(link).toHaveValue('https://mixes.test/other');
	await expect.element(link).toHaveAccessibleDescription('Another of your mixes has this link');
});
