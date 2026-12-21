import { describe, expect, it } from 'vitest';
import { drawList, itDrawsAListCard } from '#lib/testing/list-card.ts';
import ChartsCard from './ChartsCard.svelte';
import { charts } from './fixtures.ts';

describe("the charts' podium", () => {
	itDrawsAListCard(ChartsCard, charts);

	it('stands the top three second, first, third, with the fourth and fifth by rank under the title', async () => {
		const { words } = await drawList(ChartsCard, charts);
		const [first, second, third, fourth, fifth] = charts.rows;

		expect(words.indexOf(second.name)).toBeLessThan(words.indexOf(first.name));
		expect(words.indexOf(first.name)).toBeLessThan(words.indexOf(third.name));
		expect(words).toContain(`4 ${fourth.name} · 5 ${fifth.name}`);

		for (const row of [first, second, third]) expect(words).toContain(row.detail);
	});
});
