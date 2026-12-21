import { describe, expect, it } from 'vitest';
import { drawList, itDrawsAListCard } from '#lib/testing/list-card.ts';
import DjsCard from './DjsCard.svelte';
import { djs } from './fixtures.ts';

describe("Find DJs' radar", () => {
	itDrawsAListCard(DjsCard, djs);

	it('names each city with its count beside its blip', async () => {
		const { words } = await drawList(DjsCard, djs);

		for (const row of djs.rows) expect(words).toContain(`${row.name} ${row.detail}`);
	});

	it('draws its blips from the cities it lists', async () => {
		const moved = djs.rows.map((row, i) => ({ ...row, share: i ? 1 : 0.1 }));

		expect((await drawList(DjsCard, { ...djs, rows: moved })).backdrop).not.toBe(
			(await drawList(DjsCard, djs)).backdrop
		);
	});
});
