import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, property } from '../../../lib/record-testing';

const PROFILE = 'computer.localnetwork.profile';

/** A valid profile named `name`, with `sections` and `basics` over the defaults. */
const profileRecord = (
	name: string,
	sections: JsonObject = { performer: {} },
	basics: JsonObject = {}
): JsonObject => ({
	basics: { name, location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 }, ...basics },
	...sections,
	createdAt: '2026-01-01T00:00:00.000Z',
	updatedAt: '2026-01-01T00:00:00.000Z'
});

/** Delivers `did`'s profile at `rkey`; answers with what was kept. */
const add = async (did: string, record: JsonObject, rkey = 'self') => (await deliver(PROFILE, did, rkey, record)).kept;

const both = profileRecord('Ada', {
	performer: {
		genres: ['techno'],
		fees: [{ tier: 'emerging' }],
		mixes: [{ title: 'Boiler', url: 'https://mixes.test/boiler' }]
	},
	promoter: { cities: [{ city: 'Leipzig', country: 'DE' }] }
});

describe('profile record script', () => {
	it("should keep every account's profile at the key self as written", async () => {
		// Act
		const kept = [
			await add('did:plc:ada', both),
			await add('did:plc:bea', { ...profileRecord('Bea'), basics: { name: 'Bea' } })
		];

		// Assert
		expect(kept).toEqual([
			{ $type: PROFILE, ...both },
			{ $type: PROFILE, ...profileRecord('Bea'), basics: { name: 'Bea' } }
		]);
	});

	it('should skip a profile at any other key', async () => {
		expect(await add('did:plc:ada', both, 'other')).toBeNull();
	});

	it('should skip a profile with a field the site reads of the wrong type', async () => {
		// Act
		const kept = [
			await add('did:plc:cy', { ...both, basics: {} }),
			await add('did:plc:di', profileRecord('Di', { performer: { genres: 'techno' } })),
			await add('did:plc:ed', profileRecord('Ed', { performer: { fees: [{ tier: 2 }] } })),
			await add('did:plc:fi', profileRecord('Fi', {}, { avatar: { cid: 'bafy', mimeType: 'image/png' } })),
			await add('did:plc:gu', profileRecord('Gu', { promoter: { cities: [{ city: 'Leipzig' }] } })),
			await add('did:plc:hal', profileRecord('Hal', { performer: { capacity: { min: '100' } } })),
			await add('did:plc:io', profileRecord('Io', { performer: { mixes: [{ title: 'Untitled' }] } })),
			await add('did:plc:jo', profileRecord('Jo', {}, { links: [{ kind: 'website' }] })),
			await add('did:plc:ka', { ...profileRecord('Ka'), updatedAt: null })
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it("should skip a profile with a place outside its lexicon's bounds, and keep one at them", async () => {
		// Arrange
		const place = (fields: JsonObject) => ({ location: { city: 'Leipzig', country: 'DE', ...fields } });
		// 1,000 UTF-8 bytes in 500 characters. One 'ä' more is 1,002 bytes, which only a byte count refuses.
		const atMost = { city: 'ä'.repeat(500), region: 'ä'.repeat(500), latE6: 90_000_000, lngE6: -180_000_000 };
		const bounds = profileRecord('Vi', undefined, place(atMost));

		// Act
		const kept = [
			await add('did:plc:na', profileRecord('Na', undefined, place({ city: 'ä'.repeat(501) }))),
			await add('did:plc:ol', profileRecord('Ol', undefined, place({ city: '' }))),
			await add('did:plc:pi', profileRecord('Pi', undefined, place({ country: 'DEU' }))),
			await add('did:plc:qu', profileRecord('Qu', undefined, place({ country: 'D' }))),
			// Two bytes once it's text, but a number.
			await add('did:plc:wy', profileRecord('Wy', undefined, place({ country: 12 }))),
			await add('did:plc:ro', profileRecord('Ro', undefined, place({ region: 'ä'.repeat(501) }))),
			await add('did:plc:su', profileRecord('Su', undefined, place({ latE6: 90_000_001 }))),
			await add('did:plc:ty', profileRecord('Ty', undefined, place({ lngE6: -180_000_001 }))),
			await add(
				'did:plc:ul',
				profileRecord('Ul', { promoter: { cities: [{ city: 'x'.repeat(1001), country: 'DE' }] } })
			)
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
		expect(await add('did:plc:vi', bounds)).toEqual({ $type: PROFILE, ...bounds });
	});

	it('should remove a deleted profile', async () => {
		// Arrange
		await add('did:plc:lu', both);

		// Act
		const { kept } = await deliver(PROFILE, 'did:plc:lu', 'self', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should keep the longest profile its lexicon allows within the instruction limit', async () => {
		// Arrange
		const twelve = (make: (i: number) => Json) => Array.from({ length: 12 }, (_, i) => make(i));
		const place = { city: 'Leipzig', country: 'DE', region: 'Saxony', latE6: 51_340_000, lngE6: 12_370_000 };

		const longest = profileRecord(
			'Mo',
			{
				performer: {
					genres: twelve((i) => `genre ${i}`),
					formats: twelve((i) => `format ${i}`).slice(0, 8),
					setTypes: twelve((i) => `set type ${i}`).slice(0, 10),
					highlights: twelve((i) => `highlight ${i}`),
					fees: twelve((i) => ({ label: `Level ${i}`, tier: 'emerging' })),
					mixes: twelve((i) => ({ title: `Mix ${i}`, url: `https://mixes.test/${i}` }))
				},
				promoter: { cities: twelve(() => place) }
			},
			{ links: twelve((i) => ({ kind: 'website', url: `https://example.test/${i}`, label: `Site ${i}` })) }
		);

		// Act
		const kept = await add('did:plc:mo', longest);

		// Assert
		expect(kept).toEqual({ $type: PROFILE, ...longest });
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			PROFILE,
			() => both,
			{ authors: ['did:plc:ada', 'did:plc:bea'], rkeys: ['self', 'self', '3kprofile'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
