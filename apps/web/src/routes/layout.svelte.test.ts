import { createRawSnippet } from 'svelte';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import { draftKey } from '#lib/form-draft.page-only.svelte.ts';
import { setLocale } from '#lib/paraglide/runtime.js';
import { SIGNED_OUT_COOKIE } from '#lib/signed-out-drafts.ts';
import type { Viewer } from '#lib/types.ts';
import Layout from './+layout.svelte';

const viewer: Viewer = {
	did: 'did:plc:pat',
	handle: 'pat.test',
	roles: [],
	isAdmin: false,
	isStaff: false,
	spacesCapable: true
};

const children = createRawSnippet(() => ({ render: () => '<div></div>' }));

const mine = draftKey(viewer, 'project:new')!;

const theirs = draftKey({ did: 'did:plc:neon' }, 'project:new')!;

const signedOut = () => document.cookie.includes(`${SIGNED_OUT_COOKIE}=`);

/** Resolves after `count` frames have been painted, so a layout shift in between has been reported. */
const frames = async (count: number) => {
	for (let frame = 0; frame < count; frame++) await new Promise(requestAnimationFrame);
};

beforeEach(() => {
	for (const key of [mine, theirs]) localStorage.setItem(key, JSON.stringify({ savedAt: '', base: '', values: {} }));
});

afterEach(async () => {
	for (const key of [mine, theirs]) localStorage.removeItem(key);
	document.cookie = `${SIGNED_OUT_COOKIE}=; Max-Age=0; Path=/`;
	await page.viewport(414, 896);
	// setLocale writes its cookie too, which the next file's tests would read.
	await setLocale('en', { reload: false });
	document.cookie = 'ln_locale=; Max-Age=0; Path=/';
});

it('drops the drafts of the accounts the sign-out response names on the next page load, and only theirs', async () => {
	// As /logout sets it: encoded, and naming each account signed out since the app's scripts last ran.
	document.cookie = `${SIGNED_OUT_COOKIE}=${encodeURIComponent(`did:plc:other ${viewer.did}`)}; Path=/`;
	await render(Layout, { params: {}, data: { viewer: null, pendingRequests: 0 }, children });

	expect(localStorage.getItem(mine)).toBeNull();
	expect(localStorage.getItem(theirs)).not.toBeNull();
	expect(signedOut()).toBe(false);
});

it('keeps drafts when nobody signed out, like a session that needs signing in again', async () => {
	await render(Layout, { params: {}, data: { viewer: null, pendingRequests: 0 }, children });

	expect([localStorage.getItem(mine), localStorage.getItem(theirs)]).not.toContain(null);
});

// What a page streams in after its first paint: a list that comes back longer than its placeholders, or shorter.
it.each([
	['longer', 400, 700],
	['shorter', 700, 400]
])("moves nothing on screen when a short page's streamed content comes back %s, on a desktop", async (_, from, to) => {
	// Lighthouse's desktop viewport, where a short page's footer used to sit in view.
	await page.viewport(1350, 940);
	const late = createRawSnippet(() => ({ render: () => `<div id="late" style="height: ${from}px"></div>` }));
	await render(Layout, { params: {}, data: { viewer: null, pendingRequests: 0 }, children: late });
	// The first layout to use a web font starts loading it, and the swap moves the header's links a frame after the font
	// is ready. Once a frame has laid the page out, every font it needs is loading, so after they're ready and the swap
	// is painted, only the streamed content can move anything.
	await frames(1);
	await document.fonts.ready;
	await frames(2);
	const shifts: PerformanceEntry[] = [];
	const observer = new PerformanceObserver((list) => shifts.push(...list.getEntries()));
	observer.observe({ type: 'layout-shift' });
	await frames(2);

	document.getElementById('late')!.style.height = `${to}px`;
	await frames(2);
	// Entries the browser has recorded but not yet handed to the callback.
	shifts.push(...observer.takeRecords());
	observer.disconnect();

	// Each as its score and what moved, should one turn up.
	expect(shifts.map((shift) => shift.toJSON())).toEqual([]);
});

it('links /for from the footer on every page, since the header leaves it out', async () => {
	await render(Layout, { params: {}, data: { viewer: null, pendingRequests: 0 }, children });

	await expect
		.element(page.getByRole('contentinfo').getByRole('link', { name: "Who it's for" }))
		.toHaveAttribute('href', '/for');
});

it('takes every word in the footer from the message catalog, so en-XA leaves no plain English there', async () => {
	await setLocale('en-XA', { reload: false });
	await render(Layout, { params: {}, data: { viewer: null, pendingRequests: 0 }, children });

	await expect.element(page.getByRole('contentinfo').getByRole('link').first()).toBeVisible();
	expect(page.getByRole('contentinfo').element().textContent).not.toMatch(/[A-Za-z]/);
});
