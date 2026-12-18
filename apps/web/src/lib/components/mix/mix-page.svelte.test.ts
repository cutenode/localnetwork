import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { sampleReport } from '#lib/mix/sample.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { sharedPost, shareLink } from '#lib/testing/share.ts';
import type { DjSetView } from '#lib/types.ts';
import MixPage from './MixPage.svelte';

const set = { uri: 'at://did:plc:neon/computer.localnetwork.dj.set/3kset', cid: 'bafylinked' };

/** The set's page, by the DJ's DID, which sends a visitor on to their handle. */
const SET_PAGE = '/@did:plc:neon/sets/3kset';

const view: DjSetView = { ...set, title: 'Closing', date: '2026-09-01', venue: 'Halle Nord', trackCount: 24 };

const show = (sets?: Promise<Map<string, DjSetView> | null>) =>
	render(MixPage, {
		by: { name: 'Neon Tide', href: '/@neon.test', avatarUrl: null },
		mix: { title: 'Tidal Hours', url: 'https://mixes.test/tidal', set },
		report: sampleReport,
		sets,
		source: Promise.resolve(null)
	});

it('links back to its performer, and shows the set the mix was recorded at with the report', async () => {
	await show(Promise.resolve(new Map([[set.uri, { ...view, cid: 'bafyedited' }]])));
	await expect.element(page.getByRole('link', { name: 'Neon Tide' })).toHaveAttribute('href', '/@neon.test');
	await expect.element(page.getByRole('link', { name: 'Closing' })).toHaveAttribute('href', SET_PAGE);
	await expect.element(page.getByText(/Changed since it was linked/)).toBeInTheDocument();
	// The page is titled with the performer's name for the mix, not the one in the exported report.
	await expect.element(page.getByRole('heading', { level: 1, name: 'Tidal Hours' })).toBeInTheDocument();
});

it("still links the set's page when the directory is down", async () => {
	await show(Promise.resolve(null));
	await expect.element(page.getByRole('link', { name: 'linked set' })).toHaveAttribute('href', SET_PAGE);
});

it('shares its page on Bluesky beside Listen, and leaves a page kept out of search without it', async () => {
	const meta = { ...PAGE_META, title: 'Tidal Hours by Neon Tide', url: 'https://localnetwork.test/@neon.test/mixes/1' };

	const props = {
		by: { name: 'Neon Tide', href: '/@neon.test', avatarUrl: null },
		mix: { title: 'Tidal Hours', url: 'https://mixes.test/tidal' },
		report: sampleReport,
		source: Promise.resolve(null)
	};

	const screen = await render(MixPage, { ...props, meta });

	await expect.element(shareLink()).toBeVisible();
	expect(sharedPost()).toBe(`Tidal Hours by Neon Tide\n${meta.url}`);
	expect(shareLink().element().previousElementSibling?.textContent).toMatch(/^Listen on/);
	await screen.unmount();
	await render(MixPage, { ...props, meta: { ...meta, noindex: true } });

	await expect.element(page.getByRole('heading', { level: 1, name: 'Tidal Hours' })).toBeVisible();
	expect(shareLink().elements()).toHaveLength(0);
});

it("shows its performer's picture beside their name when they have one", async () => {
	await render(MixPage, {
		by: { name: 'Neon Tide', href: '/@neon.test', avatarUrl: '/media/did:plc:neon/bafkreiavatar' },
		mix: { title: 'Tidal Hours', url: 'https://mixes.test/tidal' },
		report: sampleReport,
		source: Promise.resolve(null)
	});

	const by = page.getByRole('link', { name: 'Neon Tide' });
	await expect.element(by).toBeInTheDocument();
	expect(by.element().querySelector('img')?.getAttribute('src')).toBe('/media/did:plc:neon/bafkreiavatar');
});
