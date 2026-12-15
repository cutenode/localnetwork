import { expect, it } from 'vitest';
import { addressOf } from '#lib/places.ts';
import type { PerformerSection, ProfileRecord, RecordLocation } from '#lib/types.ts';
import { listedDemoDj } from '#lib/testing/listed-performers.ts';
import { directorySample, sampleNight } from './landing.ts';
import { ADDRESS } from '#lib/nsid.ts';

/** The seed data's first DJ, with `changes` made to their profile. */
const djWith = (changes: Partial<ProfileRecord>) => {
	const dj = listedDemoDj(0);
	const { profile } = dj.dj;

	return { ...dj, dj: { ...dj.dj, profile: { ...profile, record: { ...profile.record, ...changes } } } };
};

/** City points with one for London (GeoNames', not the seed's), as CityPoints reads them. */
const points = {
	pointOf: async (location: RecordLocation | undefined) => {
		const city = addressOf(location);

		return city?.locality === 'London' && city.country === 'GB' ? { latE6: 51_508_530, lngE6: -125_740 } : null;
	}
};

it('asks the matcher about nothing for a listing without a genre', async () => {
	expect(await sampleNight(djWith({ performer: { genres: [] } }), points)).toBeNull();
});

it("asks about a DJ's main sound near their city's point, as the same search on /match", async () => {
	expect(await sampleNight(listedDemoDj(0), points)).toMatchObject({
		genre: 'jungle',
		place: 'London, GB',
		href: '/match?go=1&genres=jungle&radius=50&place=London%2C+GB&lat=51.50853&lng=-0.12574'
	});
});

it('asks the matcher about nothing for a DJ listing without a performer section', async () => {
	const dj = listedDemoDj(0);
	const { performer: _performer, ...record } = dj.dj.profile.record;

	expect(await sampleNight({ ...dj, dj: { ...dj.dj, profile: { ...dj.dj.profile, record } } }, points)).toBeNull();
});

it('asks about a main sound anywhere for a listing with no place, or a city with no point', async () => {
	const { location: _location, ...basics } = listedDemoDj(0).dj.profile.record.basics;

	const anywhere = {
		criteria: { genres: ['jungle'], location: undefined, radiusKm: 50 },
		genre: 'jungle',
		place: null,
		href: '/match?go=1&genres=jungle&radius=50'
	};

	expect(await sampleNight(djWith({ basics }), points)).toEqual(anywhere);
	const leeds = djWith({ basics: { ...basics, location: { $type: ADDRESS, locality: 'Leeds', country: 'GB' } } });

	expect(await sampleNight(leeds, points)).toEqual(anywhere);
});

it('passes over the newest listing when it names no genres, for one filled in', async () => {
	const filled: PerformerSection = {
		tagline: 'Late-night jungle',
		fees: [{ tier: 'established' }],
		genres: ['jungle']
	};

	const { genres: _genres, ...noGenres } = filled;
	const complete = djWith({ performer: filled });

	const sample = await directorySample({
		search: async () => ({ items: [djWith({ performer: noGenres }), complete], total: 2, page: 1, pageSize: 12 }),
		stats: async () => ({ total: 2, djs: 2, cityCount: 1, genres: [], cities: [] })
	});

	expect(sample).toEqual({ example: complete, djs: 2, cities: 1 });
});
