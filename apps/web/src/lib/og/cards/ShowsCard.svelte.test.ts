import { describe, expect, it } from 'vitest';
import { drawList, itDrawsAListCard } from '#lib/testing/list-card.ts';
import { shows } from './fixtures.ts';
import ShowsCard from './ShowsCard.svelte';

describe("the Shows page's bill", () => {
	itDrawsAListCard(ShowsCard, shows);

	it('bills the first three nights in order with their dates, and the fourth and fifth on one line', async () => {
		const { words } = await drawList(ShowsCard, shows);
		const [first, second, third, fourth, fifth] = shows.rows;

		for (const row of [first, second, third]) expect(words).toContain(`${row.lead.toUpperCase()} ${row.name}`);

		expect(words.indexOf(first.name)).toBeLessThan(words.indexOf(second.name));
		expect(words.indexOf(second.name)).toBeLessThan(words.indexOf(third.name));
		expect(words).toContain(`${fourth.name} · ${fifth.name}`);
	});
});
