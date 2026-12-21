import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import VenueSettings from './VenueSettings.svelte';

const place = { name: 'Tresor', address: { country: 'DE', locality: 'Berlin', street: 'Köpenicker Str. 70' } };

const blocks = [
	{ rkey: '3a', kind: 'party', name: 'Night Shift' },
	{ rkey: '3b', kind: 'profile', name: '@dj.test' }
];

describe('VenueSettings', () => {
	it('shows owners both sections, with the mode picked and each block to take away', async () => {
		await render(VenueSettings, {
			place,
			approval: 'approval',
			nightEnds: '04:30',
			can: { edit: true, block: true },
			blocks
		});

		await expect.element(page.getByRole('radio', { name: /Venue approves/ })).toBeChecked();
		await expect.element(page.getByRole('radio', { name: /Anyone can list/ })).not.toBeChecked();
		await expect.element(page.getByLabelText('Nights end at')).toHaveValue('04:30');
		await expect.element(page.getByRole('button', { name: 'Unblock Night Shift' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Unblock @dj.test' })).toBeVisible();
		const nightShift = page.getByRole('listitem').filter({ hasText: 'Night Shift' });
		await expect.element(nightShift.getByText('Party', { exact: true })).toBeVisible();
	});

	it("leaves out what the viewer can't change, and says when nobody's blocked", async () => {
		await render(VenueSettings, {
			place,
			approval: 'open',
			nightEnds: '06:00',
			can: { edit: false, block: true },
			blocks: []
		});

		await expect.element(page.getByRole('heading', { name: 'Events that name this venue' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: 'When the night ends' })).not.toBeInTheDocument();
		await expect.element(page.getByText("Nobody's blocked.")).toBeVisible();
	});

	it('shows someone who can only edit the approval mode, and nothing about blocks', async () => {
		await render(VenueSettings, {
			place,
			approval: 'open',
			nightEnds: '06:00',
			can: { edit: true, block: false },
			blocks: []
		});

		await expect.element(page.getByRole('radio', { name: /Anyone can list/ })).toBeChecked();
		await expect.element(page.getByRole('heading', { name: 'Blocked' })).not.toBeInTheDocument();
	});

	it('offers the card colors to someone who can edit the page, starting from the saved ones', async () => {
		const cardColors = { background: '#14213d', accent: '#fca311' };
		await render(VenueSettings, {
			place,
			approval: 'open',
			nightEnds: '06:00',
			cardColors,
			can: { edit: true, block: false },
			blocks: []
		});

		await expect.element(page.getByRole('heading', { name: 'Link preview' })).toBeVisible();
		await expect.element(page.getByLabelText('Card colors')).toHaveValue('own');
		await expect.element(page.getByLabelText('Background')).toHaveValue(cardColors.background);
	});

	it('refills the block form after a refusal', async () => {
		await render(VenueSettings, {
			place,
			approval: 'open',
			nightEnds: '06:00',
			can: { edit: true, block: true },
			blocks: [],
			values: { kind: 'act', name: 'crew' }
		});

		await expect.element(page.getByRole('combobox', { name: 'Block a' })).toHaveValue('act');
		await expect.element(page.getByRole('combobox', { name: 'Handle or link' })).toHaveValue('crew');
		await expect.element(page.getByRole('heading', { name: 'Blocked' })).toBeVisible();
	});

	it('fills the name and address from the venue, and after a refusal from what was sent', async () => {
		const { rerender } = await render(VenueSettings, {
			place,
			approval: 'open',
			nightEnds: '06:00',
			can: { edit: true, block: false },
			blocks: []
		});

		await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Tresor');
		await expect.element(page.getByRole('textbox', { name: 'Street address' })).toHaveValue('Köpenicker Str. 70');
		await expect.element(page.getByRole('textbox', { name: 'City' })).toHaveValue('Berlin');
		await expect.element(page.getByRole('textbox', { name: 'Region' })).toHaveValue('');
		await expect.element(page.getByRole('textbox', { name: 'Country code' })).toHaveValue('DE');

		await rerender({ values: { venueName: 'Tresor Club', country: 'Germany' } });

		await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Tresor Club');
		await expect.element(page.getByRole('textbox', { name: 'Country code' })).toHaveValue('Germany');
	});
});
