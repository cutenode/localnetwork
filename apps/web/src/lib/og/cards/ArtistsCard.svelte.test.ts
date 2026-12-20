import { describe, expect, it } from 'vitest';
import { drawList, itDrawsAListCard } from '#lib/testing/list-card.ts';
import ArtistsCard from './ArtistsCard.svelte';
import { artists } from './fixtures.ts';

describe("the Artists page's mix", () => {
	itDrawsAListCard(ArtistsCard, artists);

	it('names each artist in order over its stretch, with its plays and DJs under', async () => {
		const { words } = await drawList(ArtistsCard, artists);
		const at = artists.rows.map((row) => words.indexOf(`${row.name} ${row.detail} ${row.note}`));

		expect(at).not.toContain(-1);
		expect(at).toEqual(at.toSorted((a, b) => a - b));
	});
});
