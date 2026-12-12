import { expect, it } from 'vitest';
import type { PerformerSection, ProfileRecord } from '#lib/types.ts';
import { listedDemoDj } from '#lib/testing/listed-performers.ts';
import { directorySample, sampleNight } from './landing.ts';

/** The seed data's first DJ, with `changes` made to their profile. */
const djWith = (changes: Partial<ProfileRecord>) => {
	const dj = listedDemoDj(0);
	const { profile } = dj.dj;

	return { ...dj, dj: { ...dj.dj, profile: { ...profile, record: { ...profile.record, ...changes } } } };
};

it('asks the matcher about nothing for a listing without a genre', () => {
	expect(sampleNight(djWith({ performer: { genres: [] } }))).toBeNull();
});

it("asks about a DJ's main sound near their city, as the same search on /match", () => {
	expect(sampleNight(listedDemoDj(0))).toMatchObject({
		genre: 'jungle',
		place: 'London, GB',
		href: '/match?go=1&genres=jungle&radius=50&place=London%2C+GB&lat=51.54&lng=-0.05'
	});
});

it('asks the matcher about nothing for a DJ listing without a performer section', () => {
	const dj = listedDemoDj(0);
	const { performer: _performer, ...record } = dj.dj.profile.record;

	expect(sampleNight({ ...dj, dj: { ...dj.dj, profile: { ...dj.dj.profile, record } } })).toBeNull();
});

it('asks about a main sound anywhere for a listing with no place', () => {
	const { location: _location, ...basics } = listedDemoDj(0).dj.profile.record.basics;

	expect(sampleNight(djWith({ basics }))).toEqual({
		criteria: { genres: ['jungle'], location: undefined, radiusKm: 50 },
		genre: 'jungle',
		place: null,
		href: '/match?go=1&genres=jungle&radius=50'
	});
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
