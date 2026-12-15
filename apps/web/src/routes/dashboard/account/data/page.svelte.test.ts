import { page } from 'vitest/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { accountLayout } from '#lib/testing/account.ts';
import type { HeldRecordView, WebSessionView } from '#lib/types.ts';
import type { PageProps } from './$types';
import Page from './+page.svelte';

const held = (kind: HeldRecordView['kind'], uri: string): HeldRecordView => ({
	uri,
	kind,
	title: 'A record',
	excerpt: null,
	createdAt: '2026-10-30T20:00:00Z'
});

const session = (browser: string | null, current = false): WebSessionView => ({
	browser,
	signedInAt: '2026-12-01T10:00:00Z',
	expiresAt: '2026-12-31T10:00:00Z',
	current
});

const open = (records: PageProps['data']['records'], sessions = [session('Firefox 133, macOS', true)]) =>
	render(Page, { params: {}, form: null, data: { ...accountLayout, records, sessions } });

const row = (name: string) => page.getByRole('listitem').filter({ hasText: name });

afterEach(() => {
	vi.restoreAllMocks();
});

it('counts what is held by type, with the records one step down', async () => {
	await open([held('booking', 'a'), held('booking', 'b'), held('request', 'c')]);

	await expect
		.element(page.getByRole('link', { name: 'Booking messages' }))
		.toHaveAttribute('href', '/dashboard/account/data/booking');
	await expect.element(row('Booking messages')).toHaveTextContent('Booking messages Inquiries and messages 2');
	await expect
		.element(page.getByRole('link', { name: 'Review requests' }))
		.toHaveAttribute('href', '/dashboard/account/data/request');
	await expect.element(row('Review requests')).toHaveTextContent("Review requests What you've asked staff for 1");
});

it('shows a type with nothing held as nothing, with nowhere to go', async () => {
	await open([held('booking', 'a')]);

	await expect
		.element(row('Press kit drafts'))
		.toHaveTextContent("Press kit drafts Changes you haven't published yet 0");
	await expect.element(page.getByRole('link', { name: 'Press kit drafts' })).not.toBeInTheDocument();
});

it('says what can and cannot be done, offering no download that does not exist', async () => {
	await open([]);

	await expect.element(page.getByRole('heading', { name: 'What you can do' })).toBeVisible();
	await expect.element(page.getByText('Delete', { exact: true })).toBeVisible();
	await expect.element(page.getByText(/download/i)).not.toBeInTheDocument();
});

it('keeps the room of every type while the counts load', async () => {
	await open(new Promise(() => {}));

	await expect.element(page.getByRole('status', { name: 'Loading your data' })).toBeInTheDocument();
	expect(page.getByRole('status', { name: 'Loading your data' }).getByRole('listitem').elements()).toHaveLength(4);
	await expect.element(page.getByRole('link', { name: 'Booking messages' })).not.toBeInTheDocument();
});

it('offers to try again when the counts fail', async () => {
	const failed = Promise.reject(new Error('directory down'));
	// Handled here as SvelteKit's streaming does, so the browser doesn't report it before the page reads it.
	failed.catch(() => {});
	await open(failed);

	await expect.element(page.getByText("Couldn't load your data")).toBeVisible();
	await expect
		.element(page.getByRole('link', { name: 'Try again' }))
		.toHaveAttribute('href', '/dashboard/account/data');
});

it('lists each signed-in browser, marking this one, and names one its User-Agent never did', async () => {
	await open([], [session('Firefox 133, macOS', true), session(null)]);

	const browsers = page.getByRole('list', { name: 'Signed-in browsers' }).getByRole('listitem');
	expect(browsers.elements()).toHaveLength(2);
	await expect
		.element(browsers.nth(0))
		.toHaveTextContent('Firefox 133, macOS Signed in Dec 1, 2026 · kept until Dec 31, 2026 This browser');
	await expect
		.element(browsers.nth(1))
		.toHaveTextContent('Unknown browser Signed in Dec 1, 2026 · kept until Dec 31, 2026');
});

/** Clicks Sign out everywhere, answering its confirm with `answer`, and says whether the browser would post the form. */
async function signOutEverywhere(answer: boolean) {
	vi.spyOn(window, 'confirm').mockReturnValue(answer);
	let posted: boolean | undefined;

	// Runs after the form's own handler, and stops the post so the test page stays.
	const watch = (event: SubmitEvent) => {
		posted = !event.defaultPrevented;
		event.preventDefault();
	};

	document.addEventListener('submit', watch);
	await page.getByRole('button', { name: 'Sign out everywhere' }).click();
	document.removeEventListener('submit', watch);

	return posted;
}

it('signs out everywhere only once confirmed, by posting to sign-out for every session', async () => {
	await open([]);

	expect(
		page.getByRole('button', { name: 'Sign out everywhere' }).element().closest('form')?.getAttribute('action')
	).toBe('/logout?everywhere');
	expect(await signOutEverywhere(false)).toBe(false);
	expect(await signOutEverywhere(true)).toBe(true);
	expect(window.confirm).toHaveBeenLastCalledWith('Sign out of every browser, this one too?');
});
