import { existsSync, readdirSync } from 'node:fs';
import { expect, it } from 'vitest';

const here = new URL('./', import.meta.url);

/** Every component in this folder, helpers included: each one draws something on its own, so each gets both. */
const cards = readdirSync(here)
	.filter((file) => file.endsWith('.svelte') && !file.endsWith('.stories.svelte'))
	.map((file) => file.replace(/\.svelte$/, ''));

it('finds the cards', () => {
	expect(cards).toContain('PerformerCard');
});

it.each(cards)('%s has a story with screenshots, and a test of its own', (card) => {
	const story = `${card}.stories.svelte`;

	const missing = [story, `__screenshots__/${story}/`, `${card}.svelte.test.ts`].filter(
		(file) => !existsSync(new URL(file, here))
	);

	expect(missing, `${card} is missing these beside it`).toEqual([]);
});
