import { beforeEach, describe, expect, it } from 'internal.test';
import { deliver, type JsonObject, mistyped, property, publishProject } from '../../../lib/record-testing';

const SHOW = 'computer.localnetwork.show';

const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

let project = '';

let fake = '';

/** A show of `project` by `did`, with `fields` over the defaults. */
const show = (did: string, fields: JsonObject = {}): JsonObject => ({
	project,
	event: { uri: `at://${did}/community.lexicon.calendar.event/3kevent`, cid: 'bafyreievent' },
	name: 'Tidal Hours',
	startsAt: '2027-05-01T20:00:00Z',
	location: { city: 'Berlin', country: 'DE', ...BERLIN },
	createdAt: '2026-10-01T00:00:00.000Z',
	...fields
});

/** Delivers `did`'s show at `rkey`, with `fields` over the defaults; answers with what was kept. */
const announce = async (did: string, rkey: string, fields: JsonObject = {}) =>
	(await deliver(SHOW, did, rkey, show(did, fields))).kept;

describe('show record script', () => {
	beforeEach(async () => {
		project = await publishProject('3kproject', ['did:plc:dj']);
		// A project in someone else's repo doesn't make its managers count.
		fake = await publishProject('3kfake', ['did:plc:faker'], 'did:plc:stranger');
	});

	it('should keep shows by managers of the project they name, with only what listings read', async () => {
		// Act
		const kept = await announce('did:plc:dj', '3kkept', {
			venue: 'Halle Nord',
			endsAt: '2027-05-02T04:00:00Z',
			location: { city: 'Berlin', country: 'DE', region: 'Berlin', ...BERLIN, street: 'Nordufer 1' },
			status: 'community.lexicon.calendar.event#scheduled',
			tickets: 'https://tickets.example/tidal',
			description: 'Not copied'
		});

		// Assert
		expect(kept).toEqual({
			project,
			event: { uri: 'at://did:plc:dj/community.lexicon.calendar.event/3kevent', cid: 'bafyreievent' },
			name: 'Tidal Hours',
			startsAt: '2027-05-01T20:00:00Z',
			endsAt: '2027-05-02T04:00:00Z',
			venue: 'Halle Nord',
			location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...BERLIN },
			status: 'community.lexicon.calendar.event#scheduled',
			tickets: 'https://tickets.example/tidal',
			createdAt: '2026-10-01T00:00:00.000Z'
		});
	});

	it("should skip shows by anyone but the managers of the root's project they name", async () => {
		// Act
		const kept = [
			await announce('did:plc:faker', '3kfaker', { project: fake }),
			await announce('did:plc:dj', '3kelsewhere', { project: fake }),
			await announce('did:plc:nobody', '3knobody'),
			await announce('did:plc:dj', '3kodd', { project: 7 })
		];

		// Assert
		expect(kept).toEqual([null, null, null, null]);
	});

	it("should skip shows the listings can't read", async () => {
		// Act
		const kept = [
			await announce('did:plc:dj', '3kbroken', { event: 'at://did:plc:dj/x/y' }),
			await announce('did:plc:dj', '3knameless', { name: 7 }),
			await announce('did:plc:dj', '3kplaceless', { location: { city: 'Berlin' } }),
			await announce('did:plc:dj', '3kunmapped', { location: { city: 'Berlin', country: 'DE' } })
		];

		// Assert
		expect(kept).toEqual([null, null, null, null]);
	});

	it('should keep only times Postgres reads as instants, since one it can not read would fail every listing', async () => {
		// Act
		const skipped = [];

		for (const [i, startsAt] of [
			'2027-02-30T20:00:00Z',
			'2027-02-29T20:00:00Z',
			'tomorrow',
			'2027-05-01T20:00:00',
			'2027-05-01T24:00:00Z',
			'2027-05-01T20:00:00z',
			'2027-05-01T20:00:00+16:00',
			'2027-05-01T20:00:00.Z',
			'2027-13-01T20:00:00Z'
		].entries())
			skipped.push(await announce('did:plc:dj', `3ktime${i}`, { startsAt }));

		const leap = await announce('did:plc:dj', '3kleap', { startsAt: '2028-02-29T20:00:00Z' });
		const kept = await announce('did:plc:dj', '3koffset', { startsAt: '2027-05-01T20:00:00.5+02:00', endsAt: 'late' });

		// Assert
		expect(skipped).toEqual(skipped.map(() => null));
		expect(leap).toMatchObject({ startsAt: '2028-02-29T20:00:00Z' });
		expect(kept).toMatchObject({ startsAt: '2027-05-01T20:00:00.5+02:00' });
		expect(has(kept, 'endsAt')).toBe(false);
	});

	it('should leave out ticket links that are not web links', async () => {
		// Act
		const kept = [
			await announce('did:plc:dj', '3kscripted', { tickets: 'JavaScript:alert(1)' }),
			await announce('did:plc:dj', '3kshouting', { tickets: 'HTTPS://tickets.example/tidal' })
		];

		// Assert
		expect(kept.map((stored) => has(stored, 'tickets'))).toEqual([false, true]);
	});

	it('should remove a deleted show', async () => {
		// Arrange
		await announce('did:plc:dj', '3kgone');

		// Act
		const { kept } = await deliver(SHOW, 'did:plc:dj', '3kgone', null);

		// Assert
		expect(kept).toBeNull();
	});

	it('should never fail, and keep every field of the type its lexicon gives it', async () => {
		// Act
		const kept = await property(
			521,
			SHOW,
			() =>
				show('did:plc:dj', {
					endsAt: '2027-05-02T04:00:00Z',
					venue: 'Halle Nord',
					location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...BERLIN },
					status: 'community.lexicon.calendar.event#scheduled',
					tickets: 'https://tickets.example/tidal'
				}),
			{ authors: ['did:plc:dj', 'did:plc:nobody'], rkeys: ['3kprop1', '3kprop2'] },
			(stored, given) =>
				expect(
					mistyped(stored, given, {
						project: 'string',
						event: 'object',
						name: 'string',
						startsAt: 'string',
						endsAt: 'string',
						venue: 'string',
						location: 'object',
						status: 'string',
						tickets: 'string',
						createdAt: 'string'
					})
				).toEqual([])
		);

		// Assert
		expect(kept > 0).toBe(true);
	});
});

// Helpers

/** Whether the stored record `kept` has `field`. */
const has = (kept: Json, field: string) => Object.keys(kept ?? {}).includes(field);
