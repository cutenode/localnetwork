import { page } from 'vitest/browser';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { EpkDashboard, EpkWaiting } from '#lib/epk.ts';
import { loadFonts } from '#lib/testing/fonts.ts';
import { neonKit, PROMOTER, waitingOn } from '#lib/testing/press-kits.ts';
import TeamPressKits from './TeamPressKits.svelte';
import '../../../routes/layout.css';

// A face that lands after the list is in redraws its text a fraction of a pixel off the fallback's, and Chromium reports
// that as a shift this order didn't cause.
beforeEach(loadFonts);

// The shifts Chromium reports are what Lighthouse adds up as Cumulative Layout Shift, which flagged this section on
// /dashboard/press-kits (LOC-1506).

/** Chromium's layout-shift entry, which lib.dom doesn't type yet. */
type LayoutShift = PerformanceEntry & { value: number; hadRecentInput: boolean };

const isShift = (entry: PerformanceEntry): entry is LayoutShift => entry.entryType === 'layout-shift';

let shifts: LayoutShift[] = [];

const observer = new PerformanceObserver((list) => shifts.push(...list.getEntries().filter(isShift)));

afterEach(() => {
	observer.disconnect();
	shifts = [];
});

/** Two frames, so anything a resolved promise rendered has been laid out and any shift it made reported. */
const painted = async () => {
	await new Promise(requestAnimationFrame);
	await new Promise(requestAnimationFrame);
	shifts.push(...observer.takeRecords().filter(isShift));
};

const open = async () => {
	const dashboard = Promise.withResolvers<EpkDashboard>();
	const waiting = Promise.withResolvers<EpkWaiting[]>();
	await render(TeamPressKits, {
		name: 'Neon Tide',
		href: '/@neon.test',
		viewerDid: 'did:plc:neon',
		dashboard: dashboard.promise,
		waiting: waiting.promise
	});
	await expect.element(page.getByRole('status', { name: 'Loading press kits' })).toBeVisible();
	await painted();
	observer.observe({ type: 'layout-shift' });

	return {
		dashboard: () => dashboard.resolve({ kits: [{ epk: neonKit('3kclubs', 'Clubs'), drafts: [] }], drafts: [] }),
		waiting: () => waiting.resolve([waitingOn('3kclubs', 'Clubs', PROMOTER)])
	};
};

const shown = async () => {
	await expect.element(page.getByRole('heading', { name: 'Waiting for an answer' })).toBeVisible();
	await expect.element(page.getByRole('link', { name: 'Clubs', exact: true })).toBeVisible();
	await painted();
	expect(shifts.reduce((sum, shift) => sum + shift.value, 0)).toBe(0);
};

it('holds the waiting section back until the press kits are in, so it never pushes their placeholder down', async () => {
	const resolve = await open();
	resolve.waiting();
	await painted();
	await expect.element(page.getByRole('heading', { name: 'Waiting for an answer' })).not.toBeInTheDocument();

	resolve.dashboard();
	await shown();
});

it('holds the press kits back until the waiting section is in, so it never lands above them', async () => {
	const resolve = await open();
	resolve.dashboard();
	await painted();
	await expect.element(page.getByRole('status', { name: 'Loading press kits' })).toBeVisible();

	resolve.waiting();
	await shown();
});
