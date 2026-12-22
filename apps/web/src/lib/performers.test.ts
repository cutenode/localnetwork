import { expect, it } from 'vitest';
import { performerSummary } from './performers';

it('calls a listed DJ a Solo DJ at their profile, and one with no place, tagline or fees given none', () => {
	expect(
		performerSummary({
			kind: 'dj',
			dj: {
				profile: {
					did: 'did:plc:neon',
					uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
					cid: 'c',
					record: { basics: { name: 'Neon' }, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
					avatarUrl: null
				},
				handle: 'neon.test',
				genres: []
			}
		})
	).toEqual({
		uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
		href: '/@neon.test',
		name: 'Neon',
		avatarUrl: null,
		kind: 'Solo DJ',
		place: null,
		distanceKm: null,
		tagline: undefined,
		genres: [],
		fee: '',
		inquiries: false
	});
});

it("names a DJ's card by their alias", () => {
	const record = {
		basics: { name: 'Mara Lind' },
		performer: {},
		alias: 'Zephyr',
		createdAt: '2026-01-01T00:00:00Z',
		updatedAt: '2026-01-01T00:00:00Z'
	};

	const profile = {
		did: 'did:plc:mara',
		uri: 'at://did:plc:mara/computer.localnetwork.profile/self',
		cid: 'c',
		record,
		avatarUrl: null
	};

	expect(performerSummary({ kind: 'dj', dj: { profile, handle: 'mara.test', genres: [] } }).name).toBe('Zephyr');
});
