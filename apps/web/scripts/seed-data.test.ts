import { describe, expect, it } from 'vitest';
import { COLLECTION } from '../src/lib/nsid.ts';
import { validateRecord } from '../src/lib/server/atproto/lexicons.ts';
import { DEMO_DJ_PROFILES, DEMO_DJS, DEMO_FOLLOWS, DEMO_LISTED_DJ, DEMO_PEOPLE, DEMO_PROFILE } from './seed-data.ts';

/** Every account the seed makes, by handle. */
const accounts = new Set([
	'neon.test',
	'pat.test',
	'milo.test',
	'ada.test',
	DEMO_LISTED_DJ.handle,
	...DEMO_DJS.map(({ handle }) => handle),
	...DEMO_PEOPLE.map(({ handle }) => handle)
]);

const AT = '2026-11-01T00:00:00.000Z';

describe('the demo performers', () => {
	it('are profiles the lexicons take, with no fee amounts in public', () => {
		for (const profile of [DEMO_PROFILE, DEMO_LISTED_DJ.profile, ...DEMO_DJ_PROFILES.map((dj) => dj.profile)]) {
			expect(() => validateRecord(COLLECTION.profile, { ...profile, createdAt: AT, updatedAt: AT })).not.toThrow();
			expect(JSON.stringify(profile.performer)).not.toMatch(/currency|Amount/);
		}
	});

	it('give every DJ with sets a profile the seed makes', () => {
		expect(DEMO_DJS.filter(({ handle }) => !DEMO_DJ_PROFILES.some((dj) => dj.handle === handle))).toEqual([]);
		expect(DEMO_DJ_PROFILES.filter(({ handle }) => !accounts.has(handle))).toEqual([]);
	});

	it('leave nobody the seed makes without a profile', () => {
		const placed = new Set(DEMO_DJ_PROFILES.map(({ handle }) => handle));

		expect(DEMO_PEOPLE.filter(({ handle }) => !placed.has(handle))).toEqual([]);
	});

	it('follow DJs that exist', () => {
		expect(DEMO_FOLLOWS.filter(({ dj }) => !accounts.has(dj))).toEqual([]);
	});
});
