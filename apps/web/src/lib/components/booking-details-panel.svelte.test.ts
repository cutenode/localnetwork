import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { stubFormAction } from '#lib/testing/form-action.ts';
import { NEON_DETAILS } from '#lib/testing/press-kits.ts';
import BookingDetailsPanel from './BookingDetailsPanel.svelte';

afterEach(() => vi.unstubAllGlobals());

describe('BookingDetailsPanel', () => {
	it('holds the save button while a save is on its way, then lets it go', async () => {
		const server = stubFormAction();
		await render(BookingDetailsPanel, { panel: NEON_DETAILS });

		await page.getByRole('button', { name: 'Save booking details' }).click();
		await expect.element(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
		await expect.poll(() => server.sent.map((body) => body.get('bookingEmail'))).toEqual(['bookings@neon-tide.test']);

		server.answer();
		await expect.element(page.getByRole('button', { name: 'Save booking details' })).toBeEnabled();
	});

	it("shows staff None for what's not there, and names an unnamed fee level by its tier", async () => {
		await render(BookingDetailsPanel, {
			panel: {
				...NEON_DETAILS,
				editable: false,
				details: { fees: [{ tier: 'headliner', currency: 'EUR', minAmount: 2000 }] }
			}
		});

		const email = page.getByRole('definition').filter({ hasText: 'None' });
		await expect.element(email.first()).toBeVisible();
		expect(email.elements()).toHaveLength(2);
		await expect.element(page.getByText('Headliner')).toBeVisible();
		await expect.element(page.getByText('EUR 2000')).toBeVisible();
	});

	it('lists each staff read for its people, and says when staff read none', async () => {
		const { rerender } = await render(BookingDetailsPanel, { panel: NEON_DETAILS });

		const reads = page.getByRole('listitem').filter({ hasText: 'ada.test' });
		await expect.element(reads).toMatchTextContent(/@ada\.test · Oct 28, 2026/);

		await rerender({ panel: { ...NEON_DETAILS, receipts: [] } });
		await expect.element(page.getByText('No staff have read these.')).toBeVisible();
	});

	it('lists no fee levels for staff when the details have none', async () => {
		await render(BookingDetailsPanel, {
			panel: { ...NEON_DETAILS, editable: false, details: { bookingEmail: 'bookings@neon-tide.test' } }
		});

		await expect.element(page.getByText('bookings@neon-tide.test')).toBeVisible();
		expect(page.getByText('Club nights').elements()).toHaveLength(0);
	});
});
