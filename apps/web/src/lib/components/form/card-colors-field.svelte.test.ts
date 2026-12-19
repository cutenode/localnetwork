import { createRawSnippet } from 'svelte';
import { page } from 'vitest/browser';
import { assert, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { lookOf } from '#lib/og/pixels.ts';
import type { CardColors } from '#lib/types.ts';
import CardColorsField from './CardColorsField.page-only.svelte';

/** Stands in for a card: writes out the colors it was drawn in. */
const preview = createRawSnippet((colors: () => CardColors | null) => ({
	render: () => '<p></p>',
	setup: (node) => {
		$effect(() => {
			node.textContent = `Drawn in ${colors() ? `${colors()?.background} ${colors()?.accent}` : 'its name'}`;
		});
	}
}));

/** Sets a color picker the way choosing a color does. */
function pick(label: string, color: string) {
	const input = page.getByLabelText(label).element();
	assert(input instanceof HTMLInputElement);
	input.value = color;
	input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('CardColorsField', () => {
	it('leaves the colors to the name until the owner picks their own, starting from the name', async () => {
		await render(CardColorsField, { name: 'Neon Tide', preview });

		await expect.element(page.getByText('Drawn in its name')).toBeVisible();
		await expect.element(page.getByLabelText('Background')).not.toBeVisible();

		await page.getByLabelText('Card colors').selectOptions('Pick my own');

		const look = lookOf('Neon Tide');
		await expect.element(page.getByText(`Drawn in ${look.ground} ${look.colors[0]}`)).toBeVisible();
		await expect.element(page.getByLabelText('Background')).toHaveValue(look.ground);
	});

	it('draws the picked colors and says when it has to adjust them', async () => {
		await render(CardColorsField, { name: 'Neon Tide', saved: { background: '#102030', accent: '#40c0ff' }, preview });

		await expect.element(page.getByText('Drawn in #102030 #40c0ff')).toBeVisible();
		await expect.element(page.getByText("Adjusted so the card's text stays readable.")).not.toBeInTheDocument();

		pick('Background', '#f0f0f0');

		await expect.element(page.getByText('Drawn in #f0f0f0 #40c0ff')).toBeVisible();
		await expect.element(page.getByText("Adjusted so the card's text stays readable.")).toBeVisible();
	});

	it('names its fields after its prefix, so rows post one of each', async () => {
		const screen = await render(CardColorsField, { name: 'Late Room', prefix: 'mixCard', id: 'mix-card-0', preview });

		const names = [...screen.container.querySelectorAll('[name]')].map((field) => field.getAttribute('name'));
		expect(names).toEqual(['mixCardColors', 'mixCardBackground', 'mixCardAccent']);
		await expect.element(page.getByLabelText('Accent')).toHaveAttribute('id', 'mix-card-0-accent');
	});
});
