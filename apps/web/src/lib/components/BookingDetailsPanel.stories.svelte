<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { light } from '#lib/testing/light.ts';
	import { NEON_DETAILS } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import BookingDetailsPanel from './BookingDetailsPanel.svelte';

	/**
	 * A performer's private booking details: the form for the people who answer its bookings, empty and filled in, a
	 * refused save, and what staff read, with each staff read listed for its people. 1280px dark and 390px light.
	 */
	const { Story } = defineMeta({ title: 'Patterns/Booking details', component: BookingDetailsPanel, tags: ['autodocs'] });

	const empty = { ...NEON_DETAILS, details: {}, updatedAt: null, receipts: [], fees: NEON_DETAILS.fees.map((fee) => ({ ...fee, currency: '', min: '', max: '' })) };

	const staff = { ...NEON_DETAILS, editable: false };

	const says = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getByText(text, { exact: false })).toBeVisible();
	};
</script>

<Story name="Filled in" args={{ panel: NEON_DETAILS }} globals={desktop} tags={['desktop-only']} play={says('Read by staff')} />

<Story name="Filled in, phone, light" args={{ panel: NEON_DETAILS }} globals={phone} beforeEach={light} play={says('Read by staff')} />

<Story name="Empty" args={{ panel: empty }} globals={desktop} tags={['desktop-only']} play={says('No staff have read these.')} />

<Story name="No fee levels, phone, light" args={{ panel: { ...empty, fees: [] } }} globals={phone} beforeEach={light} play={says('Add fee levels to the page')} />

<Story name="Refused" args={{ panel: NEON_DETAILS, form: { error: 'Pick a currency for Festivals' } }} globals={desktop} tags={['desktop-only']} play={says('Pick a currency for Festivals')} />

<Story name="Read by staff" args={{ panel: staff }} globals={desktop} tags={['desktop-only']} play={says("You're reading these as staff.")} />

<Story name="Read by staff, phone, light" args={{ panel: staff }} globals={phone} beforeEach={light} play={says("You're reading these as staff.")} />
