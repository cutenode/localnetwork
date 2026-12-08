import { describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, projectRecord, property, ROOT } from '../../../lib/record-testing';

const PROJECT = 'computer.localnetwork.project';

/** Delivers the root's project at `rkey`, with `profile` and `fields` over a valid one; answers with what was kept. */
const publish = async (rkey: string, profile: JsonObject = {}, fields: JsonObject = {}, did = ROOT) =>
	(await deliver(PROJECT, did, rkey, projectRecord(profile, fields))).kept;

describe('project record script', () => {
	it("should keep the root's valid project records as written", async () => {
		// Act
		const kept = await publish('valid', { name: 'Valid' });

		// Assert
		expect(kept).toEqual({ $type: PROJECT, ...projectRecord({ name: 'Valid' }) });
	});

	it("should skip another account's project records", async () => {
		expect(await publish('squatter', { name: 'Squatter' }, {}, 'did:plc:stranger')).toBeNull();
	});

	it('should skip project records with a field the directory reads of the wrong type', async () => {
		// Act
		const kept = [
			await publish('paused', {}, { status: 'paused' }),
			await publish('placeless', { location: { city: 'Berlin' } }),
			await publish('unmapped', { location: { city: 'Berlin', country: 'DE', latE6: 52.5 } }),
			await publish('stringly', { capacity: { min: '100' } }),
			await publish('bad-level', { fees: [{ tier: 'emerging' }, { tier: 2 }] }),
			await publish('bad-fee', { fee: 'emerging' }),
			await publish('untimed', {}, { updatedAt: 20260101 }),
			await publish('genreless', { genres: 'techno' }),
			await publish('unmanaged', {}, { managers: ['did:plc:dj', 7] }),
			await publish('travelling', { travel: { radiusKm: '50' } })
		];

		// Assert
		expect(kept).toEqual(kept.map(() => null));
	});

	it('should keep fee levels, and the one fee older records have', async () => {
		// Act
		const levels = await publish('levels', { fees: [{ tier: 'emerging' }, { label: 'Festivals', tier: 'headliner' }] });
		const legacy = await publish('legacy', { fee: { tier: 'emerging' } });

		// Assert
		expect({ levels, legacy }).toMatchObject({ levels: { slug: 'neon-tide' }, legacy: { slug: 'neon-tide' } });
	});

	it('should read an empty object as an empty list, and false as no travel, fees or capacity', async () => {
		// Act
		const kept = {
			managers: await publish('empty-managers', {}, { managers: {} }),
			genres: await publish('empty-genres', { genres: {} }),
			travel: await publish('no-travel', { travel: false, fees: false, capacity: false })
		};

		// Assert
		expect(kept).toMatchObject({
			managers: { managers: {} },
			genres: { profile: { genres: {} } },
			travel: { profile: { travel: false } }
		});
	});

	it('should replace a project on update and remove it on delete', async () => {
		// Arrange
		await publish('kept', { name: 'Before' });

		// Act
		const updated = await publish('kept', { name: 'After' });
		const deleted = await deliver(PROJECT, ROOT, 'kept', null);

		// Assert
		expect(updated).toMatchObject({ profile: { name: 'After' } });
		expect(deleted.kept).toBeNull();
	});

	it("should keep the root's project as it was when an update to it is skipped", async () => {
		// Arrange
		await publish('steady', { name: 'Steady' });

		// Act
		const kept = await publish('steady', { name: 7 });

		// Assert
		expect(kept).toMatchObject({ profile: { name: 'Steady' } });
	});

	it('should keep the longest project its lexicon allows within the instruction limit', async () => {
		// Arrange
		const twelve = (make: (i: number) => Json) => Array.from({ length: 12 }, (_, i) => make(i));

		// Act
		const kept = await publish('longest', {
			genres: twelve((i) => `genre ${i}`),
			highlights: twelve((i) => `highlight ${i}`),
			formats: twelve((i) => `format ${i}`).slice(0, 8),
			setTypes: twelve((i) => `set type ${i}`).slice(0, 10),
			fees: twelve((i) => ({ label: `Level ${i}`, tier: 'emerging' })),
			links: twelve((i) => ({ kind: 'website', url: `https://example.test/${i}` })),
			mixes: twelve((i) => ({ title: `Mix ${i}`, url: `https://mixes.test/${i}` }))
		});

		// Assert
		expect(kept).toMatchObject({ slug: 'neon-tide' });
	});

	it('should never fail, and keep every record it lets in as written', async () => {
		// Act
		const kept = await property(
			521,
			PROJECT,
			() =>
				projectRecord({
					tagline: 'Deep grooves',
					highlights: ['Tresor'],
					travel: { radiusKm: 300 },
					fees: [{ label: 'Clubs', tier: 'emerging' }],
					capacity: { min: 100, max: 800 }
				}),
			{ authors: [ROOT, ROOT, 'did:plc:stranger'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) => expect(stored).toEqual(given)
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});
