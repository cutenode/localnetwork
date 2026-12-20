import { describe, expect, it } from 'vitest';
import { EVENT_STATUS } from '#lib/shows.ts';
import { listedEvent } from '#lib/testing/listed-events.ts';
import { djLink, showOf } from '#lib/testing/shows.ts';
import type { SupportedTrack } from '#lib/types.ts';
import { artistsCard, chartsCard, djsCard, showsCard } from './list-cards';

const track = (title: string, supports: number, artist?: string): SupportedTrack => ({
	key: title,
	title,
	artist,
	artists: artist ? [{ name: artist }] : [],
	supports
});

const NEON = djLink('did:plc:neon', 'neon.test', 'Neon Tide');

describe("the charts' card", () => {
	it('ranks the five most played tracks, each with its plays as a bar against the first', () => {
		const tracks = [6, 4, 3, 2, 1, 1].map((plays, i) => track(`Track ${i + 1}`, plays, i ? undefined : 'Ferrule'));

		expect(chartsCard({ tracks }).rows).toEqual([
			{ lead: '1', name: 'Track 1', note: 'Ferrule', detail: '6 plays', share: 1 },
			{ lead: '2', name: 'Track 2', note: null, detail: '4 plays', share: 4 / 6 },
			{ lead: '3', name: 'Track 3', note: null, detail: '3 plays', share: 0.5 },
			{ lead: '4', name: 'Track 4', note: null, detail: '2 plays', share: 2 / 6 },
			{ lead: '5', name: 'Track 5', note: null, detail: '1 play', share: 1 / 6 }
		]);
	});

	it('says nothing was played, with no rows', () => {
		expect(chartsCard({ tracks: [] })).toMatchObject({ rows: [], empty: 'Nothing played in that time yet.' });
	});
});

it("ranks the Artists page's most played artists, with how many DJs played each", () => {
	const card = artistsCard([
		{ name: 'Ferrule', mbid: 'm1', supports: 8, djCount: 3 },
		{ name: 'Kiln', supports: 2, djCount: 1 }
	]);

	expect(card.rows).toEqual([
		{ lead: '1', name: 'Ferrule', note: '3 DJs', detail: '8 plays', share: 1 },
		{ lead: '2', name: 'Kiln', note: '1 DJ', detail: '2 plays', share: 0.25 }
	]);
});

it("gives Find DJs' card how many DJs are listed where, and the cities with the most", () => {
	const card = djsCard({
		total: 12,
		cityCount: 2,
		cities: [
			{ city: 'Berlin', country: 'DE', count: 8 },
			{ city: 'London', country: 'GB', count: 4 }
		]
	});

	expect(card).toMatchObject({
		summary: '12 DJs in 2 cities, by sound, place, fee and slot',
		lead: null,
		rows: [
			{ name: 'Berlin', note: 'DE', detail: '8 DJs', share: 1 },
			{ name: 'London', note: 'GB', detail: '4 DJs', share: 0.5 }
		]
	});
});

it("lists the Shows page's next five nights, shows and events alike, leaving out cancelled ones", () => {
	const card = showsCard([
		showOf('a', NEON, { name: 'Called off', status: EVENT_STATUS.cancelled }),
		showOf('b', NEON),
		listedEvent('c'),
		listedEvent('d', { venue: { name: 'Tresor', href: '/venue/3tresor/tresor' } }),
		showOf('e', NEON, { venue: undefined }),
		showOf('f', NEON, { name: 'Fifth' }),
		showOf('g', NEON, { name: 'Sixth' })
	]);

	expect(card.rows).toEqual([
		{ lead: 'Sat 7 Nov', name: 'Tidal Hours', note: 'Halle Nord, Berlin', detail: null, share: null },
		{ lead: 'Sat 5 Dec', name: 'Winter Opening', note: 'Tresor, Berlin', detail: null, share: null },
		{ lead: 'Sat 5 Dec', name: 'Winter Opening', note: 'Tresor', detail: null, share: null },
		{ lead: 'Sat 7 Nov', name: 'Tidal Hours', note: 'Berlin', detail: null, share: null },
		{ lead: 'Sat 7 Nov', name: 'Fifth', note: 'Halle Nord, Berlin', detail: null, share: null }
	]);
});
