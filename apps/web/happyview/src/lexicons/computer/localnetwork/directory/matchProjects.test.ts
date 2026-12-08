import { afterEach, describe, expect, it, test } from 'internal.test';
import { publish, removeProjects } from '../../../../lib/query-testing';
import { CASES, deliver, type JsonObject, projectRecord, ROOT, seeded, variant } from '../../../../lib/record-testing';
import { isObject } from '../../../../lib/records';
import { GENRE_FAMILIES } from '../../../../lib/taxonomy';

const QUERY = 'computer.localnetwork.directory.matchProjects';

const PROJECT = 'computer.localnetwork.project';

const BERLIN = { latE6: 52_520_000, lngE6: 13_405_000 };

const POTSDAM = { latE6: 52_390_600, lngE6: 13_064_500 };

const MUNICH = { latE6: 48_135_100, lngE6: 11_582_000 };

/** The candidate the scoring tests start from. */
const CANDIDATE: JsonObject = {
	genres: ['techno'],
	location: { city: 'Berlin', country: 'DE', ...BERLIN },
	travel: { radiusKm: 50 },
	fees: [{ tier: 'emerging' }],
	capacity: { min: 100, max: 800 },
	setTypes: ['peak'],
	formats: ['vinyl']
};

const UNLOCATED = { location: { city: 'Berlin', country: 'DE' } };

describe(QUERY, () => {
	afterEach(removeProjects);

	it('should give a perfect local match a perfect score', async () => {
		// Act
		const match = await score({
			...BERLIN,
			radiusKm: 30,
			genres: 'techno',
			budgetTier: 'emerging',
			capacity: 300,
			setType: 'peak',
			formats: 'vinyl'
		});

		// Assert
		expect(match).toMatchObject({
			score: 100,
			inRange: true,
			reasons: [
				{ code: 'plays', genres: ['techno'] },
				{ code: 'local' },
				{ code: 'fitsBudget' },
				{ code: 'fitsRoom' },
				{ code: 'setType', setType: 'peak' },
				{ code: 'formats', formats: ['vinyl'] }
			],
			warnings: []
		});
	});

	it('should be neutral on criteria that are not given', async () => {
		// Act
		const match = await score({ radiusKm: 50 }, UNLOCATED);

		// Assert
		expect(match).toMatchObject({ score: 100, reasons: [], warnings: [] });
		expect(distanceOf(match)).toBe('none');
	});

	it('should decay with distance and mark far projects out of range unless they travel', async () => {
		// Act
		const near = await score({ ...BERLIN, radiusKm: 50 }, { location: { city: 'Potsdam', country: 'DE', ...POTSDAM } });
		const munich = { city: 'Munich', country: 'DE', ...MUNICH };
		const far = await score({ ...BERLIN, radiusKm: 50 }, { location: munich, travel: { radiusKm: 100 } });
		const traveller = await score({ ...BERLIN, radiusKm: 50 }, { location: munich, travel: { radiusKm: 1000 } });
		const unknown = await score({ ...BERLIN, radiusKm: 50 }, UNLOCATED);

		// Assert
		// What the haversine makes of Berlin to Potsdam: 27.19121258777598 km.
		expect(distanceOf(near)).toBe(27_191);
		expect(near).toMatchObject({ inRange: true, breakdown: { distance: 78 } });
		expect(far).toMatchObject({ inRange: false, breakdown: { distance: 0 }, warnings: [{ code: 'outOfRange' }] });
		expect(traveller).toMatchObject({ inRange: true, breakdown: { distance: 50 }, reasons: [{ code: 'travels' }] });
		expect(unknown).toMatchObject({ breakdown: { distance: 30 }, warnings: [{ code: 'locationUnknown' }] });
	});

	it('should score budget tiers by the cheapest fee level', async () => {
		// Act
		const budgets = [];

		for (const [tiers, budgetTier] of [
			[['established'], 'established'],
			[['emerging'], 'established'],
			[['headliner'], 'established'],
			[[], 'established'],
			[['headliner'], 'community'],
			[['headliner', 'established', 'nonsense'], 'established'],
			[['nonsense'], 'established']
		] as const) {
			const fees = tiers.map((tier) => ({ tier }));

			budgets.push(breakdownOf(await score({ radiusKm: 10, budgetTier }, { fees }), 'budget'));
		}

		// Assert
		expect(budgets).toEqual([100, 90, 35, 60, 0, 100, 60]);
	});

	it('should score the one fee older projects have', async () => {
		// Act
		const emerging = await score({ budgetTier: 'established' }, { fee: { tier: 'emerging' } }, ['fees']);
		const headliner = await score({ budgetTier: 'established' }, { fee: { tier: 'headliner' } }, ['fees']);

		// Assert
		expect([breakdownOf(emerging, 'budget'), breakdownOf(headliner, 'budget')]).toEqual([90, 35]);
	});

	it("should read fee levels that aren't a list as none, as the project record script keeps an empty object", async () => {
		// Act
		const match = await score({ budgetTier: 'established' }, { fees: {}, fee: { tier: 'emerging' } });

		// Assert
		expect(breakdownOf(match, 'budget')).toBe(60);
	});

	it('should score capacity, set type, and format fit', async () => {
		// Act
		const breakdowns = [
			breakdownOf(await score({ capacity: 1200 }), 'capacity'),
			breakdownOf(await score({ capacity: 5000 }), 'capacity'),
			breakdownOf(await score({ capacity: 100 }, {}, ['capacity']), 'capacity'),
			breakdownOf(await score({ setType: 'closing' }), 'setType'),
			breakdownOf(await score({ setType: 'closing' }, { setTypes: [] }), 'setType'),
			breakdownOf(await score({ formats: 'cdj' }), 'format'),
			breakdownOf(await score({ formats: 'cdj' }, { formats: [] }), 'format')
		];

		// Assert
		expect(breakdowns).toEqual([50, 20, 60, 50, 60, 40, 60]);
		expect(await score({ capacity: 20 })).toMatchObject({ warnings: [{ code: 'smallerRoom' }] });
	});

	it('should warn when genres do not overlap, which costs the genre weight', async () => {
		// Act
		const match = await score({ radiusKm: 10, genres: 'reggaeton' });

		// Assert
		expect(match).toMatchObject({ score: 60, breakdown: { genre: 0 }, warnings: [{ code: 'noGenreOverlap' }] });
	});

	it('should explain a mixed match with notes', async () => {
		// Act
		const match = await score(
			{
				...BERLIN,
				radiusKm: 50,
				genres: ['house', 'techno'],
				budgetTier: 'community',
				capacity: 5000,
				setType: 'peak',
				formats: ['cdj', 'vinyl']
			},
			{ location: { city: 'Potsdam', country: 'DE', ...POTSDAM }, fees: [{ tier: 'headliner' }] }
		);

		// Assert
		expect(match).toMatchObject({
			reasons: [
				{ code: 'plays', genres: ['techno'] },
				{ code: 'nearby', distanceM: 27_191 },
				{ code: 'setType', setType: 'peak' },
				{ code: 'formats', formats: ['vinyl'] }
			],
			warnings: [{ code: 'wellAboveBudget' }, { code: 'biggerRoom' }]
		});
	});

	it('should note an adjacent sound, a budget just above, a room that fits, and a different setup', async () => {
		// Act
		const notes = [
			await score({ genres: 'house' }),
			await score({ budgetTier: 'community' }),
			await score({ capacity: 300, setType: 'warmup' }),
			await score({ formats: 'cdj' })
		];

		// Assert
		expect({ notes }).toMatchObject({
			notes: [
				{ reasons: [{ code: 'adjacentSound' }] },
				{ warnings: [{ code: 'aboveBudget' }] },
				{ reasons: [{ code: 'fitsRoom' }] },
				{ warnings: [{ code: 'differentSetup' }] }
			]
		});
	});

	for (const [name, wanted, offered, genre] of [
		['exact genres, any case', 'techno', 'Techno', 100],
		["a family's headline genre and a subgenre", 'house', 'deep house', 75],
		['two subgenres of one family', 'deep house', 'tech house', 60],
		['neighbouring families', 'house', 'disco', 30],
		['unrelated families', 'techno', 'reggaeton', 0],
		['an unknown genre', 'vaporwave', 'techno', 0],
		['an unknown genre and itself', 'vaporwave', 'vaporwave', 100],
		['a family by id', 'bass', 'dubstep', 75],
		['an alias', 'garage', '2-step', 75]
	] as const)
		it(`should score ${name}`, async () => {
			// Act
			const match = await score({ genres: wanted }, { genres: [offered] });

			// Assert
			expect(breakdownOf(match, 'genre')).toBe(genre);
		});

	it('should average the best match per wanted genre and report strong matches', async () => {
		// Act
		const match = await score({ genres: ['techno', 'house'] }, { genres: ['hard techno', 'disco'] });
		const none = await score({ genres: 'house' }, { genres: [] });

		// Assert
		// (0.75 + 0.3) / 2
		expect(match).toMatchObject({ breakdown: { genre: 53 }, reasons: [{ code: 'plays', genres: ['hard techno'] }] });
		expect(breakdownOf(none, 'genre')).toBe(0);
	});

	it('should rank active projects, drop out-of-range ones, and limit results', async () => {
		// Arrange
		const disco = await publish('3lbx2kq7aaa2c', { ...CANDIDATE, genres: ['disco'] });
		const techno = await publish('3lbx2kq7bbb2c', CANDIDATE);

		const far = await publish('3lbx2kq7ccc2c', {
			...without(CANDIDATE, ['travel']),
			location: { city: 'Munich', country: 'DE', ...MUNICH }
		});

		await publish('3lbx2kq7ddd2c', CANDIDATE, { status: 'hidden' });
		const show = { ...BERLIN, radiusKm: 40, genres: 'techno' };

		// Act
		const inRange = await test.query(QUERY, show);
		const all = await test.query(QUERY, { ...show, includeOutOfRange: true });
		const limited = await test.query(QUERY, { radiusKm: 40, limit: 1 });

		// Assert
		expect(projectsIn(inRange.body)).toEqual([techno, disco]);
		// Far still plays techno (75), which beats Disco's nearby but unrelated sound (60).
		expect(projectsIn(all.body)).toEqual([techno, far, disco]);
		expect(projectsIn(limited.body).length).toBe(1);
	});

	it('should rank equal scores nearest first, then newest first', async () => {
		// Arrange
		const older = await publish('3lbx2kq7aaa2c', UNLOCATED, { createdAt: '2026-01-01T00:00:00.000Z' });
		const newer = await publish('3lbx2kq7bbb2c', UNLOCATED, { createdAt: '2026-02-01T00:00:00.000Z' });

		// Act
		const response = await test.query(QUERY, {});

		// Assert
		expect(projectsIn(response.body)).toEqual([newer, older]);
	});

	it('should always answer, whatever the project record script kept', async () => {
		// Arrange
		const random = seeded(521);
		const show = { ...BERLIN, radiusKm: 2000, genres: ['techno', 'house'], budgetTier: 'emerging', capacity: 300 };
		const kept = [];

		for (let n = 0; n < CASES; n++) {
			const rkey = `3lbx2kq7${String(n).padStart(3, '0')}c`;
			const delivery = await deliver(PROJECT, ROOT, rkey, variant(random, projectRecord(CANDIDATE)));

			if (delivery.kept !== null) kept.push(rkey);
		}

		// Act
		const response = await test.query(QUERY, { ...show, includeOutOfRange: true, limit: 50 });

		// Assert
		for (const rkey of kept) await deliver(PROJECT, ROOT, rkey, null);
		expect(kept.length > 0).toBe(true);
		expect({ status: response.status, matches: matchesIn(response.body).length }).toEqual({
			status: 200,
			matches: Math.min(kept.length, 50)
		});
	});

	it("should match 1,000 projects within production's instruction limit", async () => {
		// Arrange
		const genres = GENRE_FAMILIES.flatMap((family) => family.genres);
		const tiers = ['community', 'emerging', 'established', 'headliner'];

		for (let i = 0; i < 1000; i++)
			await publish(`3lbx2kq7${String(i).padStart(4, '0')}`, {
				name: `Project ${i}`,
				tagline: 'Deep grooves all night long',
				bio: 'A collective that plays warehouse parties and small clubs. '.repeat(5),
				highlights: ['Berghain', 'Tresor', 'Panorama Bar'],
				genres: Array.from({ length: 1 + (i % 6) }, (_, j) => genres[(i * 7 + j * 13) % genres.length]),
				location: {
					city: `City ${i % 50}`,
					country: 'DE',
					latE6: 47_000_000 + ((i * 7919) % 8_000_000),
					lngE6: 6_000_000 + ((i * 104_729) % 9_000_000)
				},
				travel: { radiusKm: i % 500 },
				fees: [{ label: 'Club', tier: tiers[i % 4] }],
				capacity: { min: 100, max: 800 + i },
				formats: i % 2 ? ['vinyl'] : ['cdj', 'vinyl'],
				setTypes: ['peak', 'closing']
			});

		const show = { ...BERLIN, budgetTier: 'emerging', capacity: 300, setType: 'peak', formats: 'vinyl' };

		// Act
		const statuses = [];

		for (const wanted of [['techno', 'house', 'disco'], genres.slice(0, 12)])
			statuses.push((await test.query(QUERY, { ...show, genres: wanted, includeOutOfRange: true })).status);

		// Assert
		expect(statuses).toEqual([200, 200]);
	});
});

// Helpers

type Match = { [key: string]: Json };

/** The matches an answer holds. */
function matchesIn(body: Json): Match[] {
	const matches = isObject(body) ? body.matches : null;

	return Array.isArray(matches) ? matches.filter(isObject) : [];
}

/** The URIs of the projects an answer matched, best first. */
const projectsIn = (body: Json) => matchesIn(body).map((match) => (isObject(match.project) ? match.project.uri : null));

/**
 * Scores the candidate, with `profile` over it and without the fields `omitted`, against a show: the only project,
 * counted even out of range.
 */
async function score(
	params: { [key: string]: Json },
	profile: JsonObject = {},
	omitted: string[] = []
): Promise<Match> {
	await publish('3lbx2kq7aaa2c', { ...without(CANDIDATE, omitted), ...profile });
	const response = await test.query(QUERY, { includeOutOfRange: true, ...params });
	const [match] = matchesIn(response.body);

	expect(matchesIn(response.body).length).toBe(1);

	return match;
}

/** `record` without the fields `keys`. */
const without = (record: JsonObject, keys: string[]): JsonObject =>
	Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key)));

/** How far a match's project is in metres, or 'none' without a searched place or its coordinates. */
const distanceOf = (match: Match) => (isObject(match.project) ? (match.project.distanceM ?? 'none') : null);

/** One factor of a match's breakdown. */
const breakdownOf = (match: Match, factor: string) => (isObject(match.breakdown) ? match.breakdown[factor] : null);
