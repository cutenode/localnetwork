import { beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import CardWaveform from './CardWaveform.svelte';
import { waveform } from './fixtures.ts';

beforeEach(loadFonts);

it("draws a mix's waveform across the card, at the height it's given", async () => {
	const { container } = await render(CardWaveform, { waveform, height: 88 });

	const svg = container.querySelector('svg');

	// Across the card less its gutters, in the columns a preview can show.
	expect(svg?.getBoundingClientRect().width).toBe(1056);
	expect(svg?.getBoundingClientRect().height).toBe(88);
	expect(svg?.getAttribute('viewBox')).toBe('0 0 528 100');
	expect(svg?.querySelectorAll('path')).toHaveLength(3);
});

it('draws nothing for a waveform with no columns', async () => {
	const { container } = await render(CardWaveform, { waveform: { low: [], mid: [], high: [] }, height: 88 });

	expect(container.querySelector('svg')).toBeNull();
});
