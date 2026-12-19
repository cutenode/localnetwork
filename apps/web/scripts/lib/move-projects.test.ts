import { createHash } from 'node:crypto';
import type { JsonObject } from '@atproto/lex-json';
import { XRPCError } from '@atproto/api';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COLLECTION, SPACE_TYPE } from '../../src/lib/nsid.ts';
import { ADDRESS } from '../../src/lib/places.ts';
import { memberSpacePolicy, type StoredRecord } from '../../src/lib/server/atproto/repo-client.ts';
import {
	backstageSpace,
	epkRequestSpace,
	plannerSpace,
	rkeyOf,
	spaceUri,
	writtenAs
} from '../../src/lib/server/atproto/spaces.ts';
import { performerUri } from '../../src/lib/server/performer-uri.ts';
import { createTestServices, ROOT } from '../../src/lib/server/testing/core.ts';
import {
	INDUSTRY_SPACE,
	jsonObject,
	type MovedMixes,
	moveProjects,
	type MoveSources,
	PROJECT,
	PROJECT_DETAILS,
	report
} from './move-projects.ts';

/** The DJ the solo project is, who signs in for the run. */
const DJ = 'did:plc:tierney';

/** Another manager of it, who asked to change it. */
const CODJ = 'did:plc:codj';

/** Someone who follows it and asked for its press kit, whose repo the run can't write. */
const FAN = 'did:plc:fan';

/** A promoter who saved it to their planner and opened a thread with it, signed in for the run. */
const PROMOTER = 'did:plc:promoter';

const RKEY = '3kproject';

const PROJECT_URI = `at://${ROOT}/${PROJECT}/${RKEY}`;

const AT = '2026-11-01T00:00:00.000Z';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices();
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

const root = () => t.net.client(ROOT);

const moderation = () => spaceUri(ROOT, SPACE_TYPE.moderation, 'main');

/** The solo project's fields a DJ's profile holds, besides its fees. */
const FIELDS = {
	tagline: 'Late-night techno',
	genres: ['techno'],
	travel: { radiusKm: 500, international: true },
	formats: ['vinyl'],
	setTypes: ['closing'],
	setLength: { minMinutes: 90, maxMinutes: 240 },
	activeSince: 2015,
	capacity: { min: 100, max: 800 },
	highlights: ['Tresor residency'],
	lookingFor: 'Warehouse closing sets',
	links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/tierney' }],
	bio: 'Plays long.',
	location: { city: 'Berlin', country: 'DE' }
};

/** Production's one project as the root wrote it, with everything that pointed at it. */
async function seed() {
	const avatar = await root().uploadBlob(new TextEncoder().encode('tierney.png'), 'image/png');

	await root().putRecord({
		collection: PROJECT,
		rkey: RKEY,
		record: {
			$type: PROJECT,
			slug: 'tierney-cyren',
			profile: {
				name: 'Tierney Cyren',
				kind: 'solo',
				...FIELDS,
				avatar,
				// From before `fees`: one level, with what it costs.
				fee: { tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 400, maxAmount: 900 },
				mixes: [{ title: 'Late Room', url: 'https://soundcloud.com/tierney/late-room' }]
			},
			managers: [DJ, CODJ],
			status: 'active',
			revision: 3,
			createdBy: DJ,
			createdAt: AT,
			updatedAt: AT
		}
	});

	await root().putSpaceRecord({
		space: spaceUri(ROOT, INDUSTRY_SPACE, 'main'),
		collection: PROJECT_DETAILS,
		rkey: RKEY,
		record: {
			$type: PROJECT_DETAILS,
			project: PROJECT_URI,
			details: { bookingEmail: 'book@tierney.test' },
			updatedAt: AT
		}
	});

	// A change CODJ asked for, still waiting.
	await t.net.client(CODJ).putSpaceRecord({
		space: moderation(),
		collection: COLLECTION.request,
		rkey: '3krequest',
		record: { $type: COLLECTION.request, kind: 'update', project: PROJECT_URI, createdAt: AT }
	});

	const kit = await root().putRecord({
		collection: COLLECTION.epk,
		rkey: '3kkit',
		record: {
			$type: COLLECTION.epk,
			project: PROJECT_URI,
			title: 'Clubs',
			access: { anyone: 'review', promoters: 'review', following: 'review', bookedWith: 'review' },
			createdAt: AT
		}
	});

	// FAN's request to see it, in the request space keyed by the project.
	const requests = await root().createSpace({
		spaceType: SPACE_TYPE.epkRequests,
		skey: RKEY,
		policy: memberSpacePolicy({ publicWrite: true })
	});

	await root().putMember({ space: requests, did: DJ, read: true, write: false });
	await t.net.client(FAN).putSpaceRecord({
		space: requests,
		collection: COLLECTION.epkRequest,
		rkey: '3kask',
		record: { $type: COLLECTION.epkRequest, epk: kit.uri, message: 'For a club night', createdAt: AT }
	});

	await t.net.client(DJ).putRecord({
		collection: COLLECTION.show,
		rkey: '3kshow',
		record: {
			$type: COLLECTION.show,
			project: PROJECT_URI,
			event: {
				uri: `at://${DJ}/community.lexicon.calendar.event/3kshow`,
				cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'
			},
			name: 'Tidal Hours',
			startsAt: AT,
			location: { city: 'Berlin', country: 'DE' },
			createdAt: AT
		}
	});

	for (const did of [FAN, PROMOTER])
		await t.net.client(did).putRecord({
			collection: COLLECTION.follow,
			rkey: '3kfollow',
			record: { $type: COLLECTION.follow, subject: PROJECT_URI, createdAt: AT }
		});

	// The DJ's profile, with a bio of their own and nothing else yet, which their session lets the run fill in.
	await t.net.client(DJ).putRecord({
		collection: COLLECTION.profile,
		rkey: 'self',
		record: {
			$type: COLLECTION.profile,
			basics: { name: 'Tierney', bio: 'My own bio' },
			performer: {},
			createdAt: AT,
			updatedAt: AT
		}
	});

	await t.net.client(PROMOTER).putSpaceRecord({
		space: plannerSpace(PROMOTER),
		collection: COLLECTION.plannerShow,
		rkey: '3kplan',
		record: {
			$type: COLLECTION.plannerShow,
			details: { title: 'Warehouse night' },
			lineup: [{ project: PROJECT_URI, slot: 'Closing', status: 'considering' }],
			createdAt: AT
		}
	});

	await t.net.client(PROMOTER).putSpaceRecord({
		space: plannerSpace(PROMOTER),
		collection: COLLECTION.plannerSave,
		rkey: sha256(PROJECT_URI),
		record: { $type: COLLECTION.plannerSave, project: PROJECT_URI, createdAt: AT }
	});

	const thread = await root().createSpace({
		spaceType: SPACE_TYPE.booking,
		skey: '3kthread',
		policy: memberSpacePolicy()
	});

	await root().putSpaceRecord({
		space: thread,
		collection: COLLECTION.bookingStatus,
		rkey: '3kopened',
		record: { $type: COLLECTION.bookingStatus, status: 'open', project: PROJECT_URI, promoter: PROMOTER, createdAt: AT }
	});

	return { kit, requests, thread, avatar };
}

/** Each save of the moved mixes, with whether the project record was still there when it was asked to. */
let saved: { mixes: MovedMixes; projectThere: boolean }[] = [];

/**
 * The run's view of the fake network: every space record and public record, and sessions for `signedIn` (the DJ and
 * the promoter unless a test says otherwise). The site's copy of the space records is up to date unless it's `backup`.
 */
const sources = (signedIn = [DJ, PROMOTER], backup: Map<string, StoredRecord> = t.net.spaceRecords): MoveSources => {
	let key = 0;
	saved = [];

	return {
		root: root(),
		sessions: new Map(signedIn.map((did) => [did, t.net.client(did)])),
		spaceRecords: async (space) =>
			backup
				.entries()
				.filter(([stored]) => stored.startsWith(`${space}|`))
				.map(([stored, { cid, value }]) => {
					const [, repo, collection, rkey] = stored.split('|');

					return { repo, collection, rkey, cid, value };
				})
				.toArray(),
		publicRecords: async (collection) =>
			t.net.records
				.entries()
				.filter(([stored]) => stored.split('|')[1] === collection)
				.map(([stored, { value }]) => {
					const [did, , rkey] = stored.split('|');

					return { did, collection, rkey, value };
				})
				.toArray(),
		now: () => '2026-11-23T00:00:00.000Z',
		newKey: () => `3kfresh${key++}`,
		rootBlob: async (cid) => t.net.blobs.get(cid)!.bytes,
		// A PDS serves a space's blob only while a record of the repo's there names it.
		spaceBlob: async (space, repo, cid) => {
			if (!JSON.stringify(t.net.spaceRecordsIn(space, repo)).includes(cid)) throw new Error('BlobNotFound');

			return t.net.blobs.get(cid)!.bytes;
		},
		saveMixes: async (mixes) => {
			saved.push({ mixes, projectThere: !!record(ROOT, PROJECT, RKEY) });
		}
	};
};

/** Every write on the fake network, to compare before and after. */
const snapshot = () =>
	JSON.stringify([
		[...t.net.records.entries()],
		[...t.net.spaceRecords.entries()],
		[...t.net.spaces.entries()].map(([uri, { members }]) => [uri, [...members]])
	]);

const record = (did: string, collection: string, rkey: string) =>
	t.net.records.get(`${did}|${collection}|${rkey}`)?.value;

const spaceRecord = (space: string, did: string, collection: string, rkey: string) =>
	t.net.spaceRecords.get(`${space}|${did}|${collection}|${rkey}`)?.value;

/** The root's copies in `space` of what others wrote in `collection`. */
const copies = (space: string, collection: string) =>
	t.net.spaceRecordsIn(space, ROOT).filter(({ uri }) => uri.includes(`/${collection}/`));

describe('moveProjects', () => {
	it("prints production's dry run for its one solo project, and writes nothing", async () => {
		// The project as production's root holds it: created by the root, its DJ known from their claim as themselves.
		const avatar = await root().uploadBlob(new TextEncoder().encode('tierney.webp'), 'image/webp');

		const performerFields = {
			tagline: 'girl rave dj',
			genres: ['dubstep', 'riddim', 'balie funk'],
			travel: { radiusKm: 10, international: true },
			formats: ['cdj'],
			setTypes: ['opener', 'warmup', 'peak', 'closing', 'allNight', 'b2b', 'daytime', 'afterhours'],
			setLength: { maxMinutes: 300, minMinutes: 60 },
			activeSince: 2024,
			capacity: { max: 1000, min: 20 },
			fees: [{ tier: 'community' }]
		};

		const basicsFields = {
			pronouns: 'they/them',
			location: { city: 'Brooklyn', country: 'US', latE6: 40650100, lngE6: -73949580, region: 'New York' },
			links: [{ url: 'https://soundcloud.com/tierneycyren', kind: 'soundcloud' }]
		};

		await root().putRecord({
			collection: PROJECT,
			rkey: RKEY,
			record: {
				$type: PROJECT,
				slug: 'tierney-cyren',
				profile: { name: 'Tierney Cyren', kind: 'solo', ...performerFields, ...basicsFields, avatar },
				managers: [DJ],
				status: 'active',
				createdBy: ROOT,
				createdAt: AT,
				updatedAt: AT
			}
		});

		await root().putSpaceRecord({
			space: spaceUri(ROOT, INDUSTRY_SPACE, 'main'),
			collection: PROJECT_DETAILS,
			rkey: RKEY,
			record: { $type: PROJECT_DETAILS, project: PROJECT_URI, details: { bookingEmail: 'book@tierney.test' } }
		});

		// Moderation: the DJ's claim on the project as themselves and FAN's claim on a venue, both approved.
		for (const [did, rkey, relationship, named] of [
			[DJ, '3kclaim', 'self', { project: PROJECT_URI }],
			[FAN, '3kvenue', 'owner', {}]
		] as const) {
			const { uri } = await t.net.client(did).putSpaceRecord({
				space: moderation(),
				collection: COLLECTION.request,
				rkey,
				record: { $type: COLLECTION.request, kind: 'claim', ...named, claim: { relationship }, createdAt: AT }
			});

			await root().createSpaceRecord({
				space: moderation(),
				collection: COLLECTION.decision,
				record: { $type: COLLECTION.decision, request: uri, outcome: 'approved', ...named, createdAt: AT }
			});
		}

		const kit = await root().putRecord({
			collection: COLLECTION.epk,
			rkey: '3kkit',
			record: { $type: COLLECTION.epk, project: PROJECT_URI, title: 'Press kit', createdAt: AT }
		});

		const requests = await root().createSpace({
			spaceType: SPACE_TYPE.epkRequests,
			skey: RKEY,
			policy: memberSpacePolicy({ publicWrite: true })
		});

		await t.net.client(FAN).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkRequest,
			rkey: '3kask',
			record: { $type: COLLECTION.epkRequest, epk: kit.uri, createdAt: AT }
		});

		// A booking thread with another DJ, which names no project.
		const thread = await root().createSpace({
			spaceType: SPACE_TYPE.booking,
			skey: '3kthread',
			policy: memberSpacePolicy()
		});

		const other = performerUri(ROOT, { kind: 'dj', did: PROMOTER });

		for (const [collection, value] of [
			[COLLECTION.bookingStatus, { status: 'open', performer: other, promoter: FAN }],
			[COLLECTION.bookingMessage, { text: 'Free on the 5th?', onBehalfOf: FAN }]
		] as const)
			await root().putSpaceRecord({
				space: thread,
				collection,
				rkey: '3kopened',
				record: { $type: collection, ...value, createdAt: AT }
			});

		for (const did of [FAN, PROMOTER])
			await t.net.client(did).putRecord({
				collection: COLLECTION.follow,
				rkey: '3kfollow',
				record: { $type: COLLECTION.follow, subject: PROJECT_URI, createdAt: AT }
			});

		// The DJ's profile in the directory: their own name and avatar, none of the project's other fields, saved since.
		const own = await t.net.client(DJ).uploadBlob(new TextEncoder().encode('me.webp'), 'image/webp');

		await t.net.client(DJ).putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: { $type: COLLECTION.profile, basics: { name: 'Tierney', avatar: own }, createdAt: AT, updatedAt: AT }
		});

		// FAN's profile names a fee level's currency and no amount.
		await t.net.client(FAN).putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: {
				$type: COLLECTION.profile,
				basics: { name: 'Fan' },
				performer: { fees: [{ tier: 'community', currency: 'USD' }] },
				createdAt: AT,
				updatedAt: AT
			}
		});

		const before = snapshot();
		// Nobody signs in for production's run.
		const result = await moveProjects(sources([]), { apply: false });
		const performer = performerUri(ROOT, { kind: 'dj', did: DJ });
		// The project's city goes to the profile as an address, without its coordinates.
		const brooklyn = { $type: ADDRESS, locality: 'Brooklyn', region: 'New York', country: 'US' };
		const unset = { performer: performerFields, basics: { ...basicsFields, location: brooklyn } };

		expect(report(result, false)).toEqual([
			`${PROJECT_URI} (tierney-cyren) -> ${DJ}'s own space, ${performer}`,
			`  would: start the performer space ${spaceUri(ROOT, SPACE_TYPE.performer, '3kfresh0')}`,
			`  would: add ${DJ} as member`,
			`  would: keep the booking details in ${spaceUri(ROOT, SPACE_TYPE.bookingDetails, '3kfresh0')}`,
			'  would: write the redirect record for /projects/tierney-cyren',
			`  would: list ${DJ} in Find DJs, as the project was`,
			`  would: point the press kit ${kit.uri} at the performer`,
			`  would: copy 1 records from ${requests} to ${epkRequestSpace(ROOT, '3kfresh0')}`,
			`  would: delete ${PROJECT_URI}`,
			...Object.entries(unset).flatMap(([section, fields]) =>
				Object.entries(fields).map(
					([name, value]) =>
						`  left as is: ${DJ}'s ${section}.${name}, theirs to set on their profile before the move: ${JSON.stringify(value)}`
				)
			),
			`  left as is: ${DJ}'s basics.name: their profile has its own, not the project's "Tierney Cyren"`,
			`  left as is: ${DJ}'s basics.avatar: their profile has its own, not the project's ${JSON.stringify(avatar)}`,
			`  left as is: at://${FAN}/${COLLECTION.follow}/3kfollow: ${FAN}'s to change`,
			`  left as is: at://${PROMOTER}/${COLLECTION.follow}/3kfollow: ${PROMOTER}'s to change`,
			`${FAN}'s profile shows what their fees cost`,
			`  left as is: ${FAN}'s fees, theirs to save again once they have a DJ page: []`,
			`Looked through 1 projects, 7 records in 3 spaces of the site's copy, and from the directory, of the accounts that signed in: 2 ${COLLECTION.profile}, 0 ${COLLECTION.show}, 2 ${COLLECTION.follow}.`,
			"Read the planners of 0 accounts. Nobody else's can be read, so a save or lineup slot there that names a project isn't listed.",
			'Dry run: nothing written. Run again with --apply to write.'
		]);
		expect(Object.values(unset).flatMap(Object.keys)).toHaveLength(12);
		expect(snapshot()).toBe(before);
		expect(result.written).toBe(0);
		expect(saved).toEqual([]);
	});

	it("moves a solo project onto its DJ's own space under a fresh key, and rewrites what named it", async () => {
		const { kit, thread } = await seed();
		const performer = performerUri(ROOT, { kind: 'dj', did: DJ });
		const result = await moveProjects(sources(), { apply: true });
		const space = spaceUri(ROOT, SPACE_TYPE.performer, '3kfresh0');

		expect(result.moves[0]).toMatchObject({ skey: '3kfresh0', performer });
		// The DJ's own space, naming the project it was, with the other manager as theirs.
		expect(spaceRecord(space, ROOT, COLLECTION.performer, 'self')).toMatchObject({
			subject: { $type: `${COLLECTION.performer}#dj`, did: DJ },
			formerly: [PROJECT_URI]
		});
		expect(spaceRecord(space, ROOT, COLLECTION.person, DJ)).toMatchObject({ role: 'member' });
		expect(spaceRecord(space, ROOT, COLLECTION.person, CODJ)).toMatchObject({ role: 'manager' });
		expect([...(t.net.spaces.get(space)?.members.keys() ?? [])].sort()).toEqual([CODJ, DJ]);

		// The old address redirects through the root's public record.
		expect(record(ROOT, COLLECTION.performerFormerly, 'tierney-cyren')).toMatchObject({
			project: PROJECT_URI,
			performer
		});

		// The fee's tier is public on the DJ's profile; what it costs, and the details, are private, in a space only the
		// root is in (ADR 0011).
		const details = spaceUri(ROOT, SPACE_TYPE.bookingDetails, '3kfresh0');
		expect(spaceRecord(details, ROOT, COLLECTION.performerDetails, 'self')).toMatchObject({
			details: {
				bookingEmail: 'book@tierney.test',
				fees: [{ tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 400, maxAmount: 900 }]
			}
		});
		expect([...(t.net.spaces.get(details)?.members.keys() ?? [])]).toEqual([]);

		// Press kits, the DJ's show, the promoter's follow and planner save, and the root's opening record.
		expect(record(ROOT, COLLECTION.epk, '3kkit')).toMatchObject({ performer });
		expect(record(ROOT, COLLECTION.epk, '3kkit')).not.toHaveProperty('project');
		// The show's copies of its event are left behind: listings read the event.
		expect(record(DJ, COLLECTION.show, '3kshow')).toEqual({
			$type: COLLECTION.show,
			performer,
			event: { uri: `at://${DJ}/community.lexicon.calendar.event/3kshow`, cid: expect.any(String) },
			createdAt: AT
		});
		expect(record(PROMOTER, COLLECTION.follow, '3kfollow')).toMatchObject({ subject: performer });
		expect(spaceRecord(plannerSpace(PROMOTER), PROMOTER, COLLECTION.plannerSave, sha256(performer))).toMatchObject({
			performer
		});
		expect(spaceRecord(plannerSpace(PROMOTER), PROMOTER, COLLECTION.plannerSave, sha256(PROJECT_URI))).toBeUndefined();
		expect(spaceRecord(plannerSpace(PROMOTER), PROMOTER, COLLECTION.plannerShow, '3kplan')).toMatchObject({
			lineup: [{ performer, slot: 'Closing', status: 'considering' }]
		});
		expect(spaceRecord(thread, ROOT, COLLECTION.bookingStatus, '3kopened')).toMatchObject({ performer });

		// FAN's follow is theirs to change, so it's listed.
		expect(result.moves[0].leftovers).toEqual(
			expect.arrayContaining([expect.stringContaining(`at://${FAN}/${COLLECTION.follow}/3kfollow`)])
		);

		// FAN's press kit request moves to the request space keyed by the DJ's space, which DJ still reads.
		const requests = epkRequestSpace(ROOT, '3kfresh0');
		expect(copies(requests, COLLECTION.epkRequest).map(({ value }) => value)).toEqual([
			expect.objectContaining({ epk: kit.uri, onBehalfOf: FAN })
		]);
		expect(t.net.spaces.get(requests)?.members.has(DJ)).toBe(true);
		expect(t.net.spaces.has(backstageSpace(ROOT, '3kfresh0'))).toBe(false);

		// CODJ's waiting change is turned down with a note, and the project itself is gone.
		const decisions = t.net
			.spaceRecordsIn(moderation(), ROOT)
			.filter((stored) => stored.uri.includes(COLLECTION.decision));

		expect(decisions.map((stored) => stored.value)).toMatchObject([
			{
				request: `${moderation()}/${CODJ}/${COLLECTION.request}/3krequest`,
				outcome: 'rejected',
				reason: "This is now Tierney Cyren's profile.",
				langs: ['en']
			}
		]);
		expect(record(ROOT, PROJECT, RKEY)).toBeUndefined();
	});

	it("copies someone's press kit request naming them, whoever it claims to be for", async () => {
		const { requests } = await seed();
		const asked = spaceRecord(requests, FAN, COLLECTION.epkRequest, '3kask')!;
		await t.net.client(FAN).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkRequest,
			rkey: '3kask',
			record: { ...asked, onBehalfOf: PROMOTER }
		});

		await moveProjects(sources(), { apply: true });

		expect(copies(epkRequestSpace(ROOT, '3kfresh0'), COLLECTION.epkRequest).map(({ value }) => value)).toEqual([
			expect.objectContaining({ onBehalfOf: FAN })
		]);
	});

	it("copies the root's grant and answer naming the copied request, and never ones someone else wrote", async () => {
		const { requests, kit } = await seed();

		const grant = (subject: string) => ({
			$type: COLLECTION.epkGrant,
			subject,
			epk: kit.uri,
			via: 'approved',
			// As the spaces alpha wrote it.
			request: writtenAs(`${requests}/${FAN}/${COLLECTION.epkRequest}/3kask`)[1],
			createdAt: AT
		});

		await root().putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkGrant,
			rkey: `3kkit:${FAN}`,
			record: grant(FAN)
		});

		const answer = (decidedBy: string) => ({
			$type: COLLECTION.epkDecision,
			// As the spaces alpha wrote it.
			request: writtenAs(`${requests}/${FAN}/${COLLECTION.epkRequest}/3kask`)[1],
			requester: FAN,
			epk: kit.uri,
			outcome: 'approved',
			decidedBy,
			createdAt: AT
		});

		await root().putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkDecision,
			rkey: '3kanswer',
			record: answer(DJ)
		});

		// Anyone can write in a request space, so FAN writes a grant for PROMOTER and an answer of their own.
		await t.net.client(FAN).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkGrant,
			rkey: `3kkit:${PROMOTER}`,
			record: grant(PROMOTER)
		});
		await t.net.client(FAN).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkDecision,
			rkey: '3kforged',
			record: answer(FAN)
		});

		await moveProjects(sources(), { apply: true });

		const moved = epkRequestSpace(ROOT, '3kfresh0');
		expect(spaceRecord(moved, ROOT, COLLECTION.epkDecision, '3kanswer')).toMatchObject({
			decidedBy: DJ,
			request: copies(moved, COLLECTION.epkRequest)[0].uri
		});
		expect(copies(moved, COLLECTION.epkDecision)).toHaveLength(1);
		expect(spaceRecord(moved, ROOT, COLLECTION.epkGrant, `3kkit:${FAN}`)).toMatchObject({
			subject: FAN,
			request: copies(moved, COLLECTION.epkRequest)[0].uri
		});
		expect(copies(moved, COLLECTION.epkGrant)).toHaveLength(1);
	});

	it("leaves a request already decided alone, though its decision names it in the spaces alpha's form", async () => {
		await seed();
		await root().putSpaceRecord({
			space: moderation(),
			collection: COLLECTION.decision,
			rkey: '3kdecision',
			record: {
				$type: COLLECTION.decision,
				request: writtenAs(`${moderation()}/${CODJ}/${COLLECTION.request}/3krequest`)[1],
				requester: CODJ,
				outcome: 'rejected',
				decidedBy: ROOT,
				createdAt: AT
			}
		});

		await moveProjects(sources(), { apply: true });

		expect(copies(moderation(), COLLECTION.decision)).toHaveLength(1);
	});

	it('keeps records that share a key apart: two requests for a press kit, and two drafts of one', async () => {
		const { requests, kit } = await seed();
		await t.net.client(PROMOTER).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkRequest,
			rkey: '3kask',
			record: { $type: COLLECTION.epkRequest, epk: kit.uri, message: 'For a festival', createdAt: AT }
		});

		const backstage = await root().createSpace({
			spaceType: SPACE_TYPE.backstage,
			skey: RKEY,
			policy: memberSpacePolicy()
		});

		for (const did of [DJ, CODJ]) {
			await root().putMember({ space: backstage, did, read: true, write: true });
			await t.net.client(did).putSpaceRecord({
				space: backstage,
				collection: COLLECTION.epkDraft,
				rkey: '3kkit',
				record: {
					$type: COLLECTION.epkDraft,
					base: { uri: kit.uri, cid: kit.cid },
					changes: { title: `Clubs, by ${did}` },
					createdAt: AT,
					updatedAt: AT
				}
			});
		}

		const copied = () =>
			[
				...copies(epkRequestSpace(ROOT, '3kfresh0'), COLLECTION.epkRequest),
				...copies(backstageSpace(ROOT, '3kfresh0'), COLLECTION.epkDraft)
			].map(({ uri, value }) => ({ uri, by: value.onBehalfOf }));

		// A run that stops after copying them, then one that finishes.
		const failing = { ...sources(), saveMixes: () => Promise.reject(new Error('disk full')) };
		await expect(moveProjects(failing, { apply: true })).rejects.toThrow('disk full');
		const first = copied();
		await moveProjects(sources(), { apply: true });

		expect(first.map(({ by }) => by)).toHaveLength(4);
		expect(new Set(first.slice(0, 2).map(({ by }) => by))).toEqual(new Set([FAN, PROMOTER]));
		expect(new Set(first.slice(2).map(({ by }) => by))).toEqual(new Set([DJ, CODJ]));
		expect(copied()).toEqual(first);
	});

	it('writes over nothing changed since on a second run from a backup taken before the first', async () => {
		const { thread } = await seed();
		const backup = new Map(t.net.spaceRecords);
		const failing = { ...sources([DJ, PROMOTER], backup), saveMixes: () => Promise.reject(new Error('disk full')) };
		await expect(moveProjects(failing, { apply: true })).rejects.toThrow('disk full');

		// FAN's request and the thread's opening record, changed on the site since.
		const requests = epkRequestSpace(ROOT, '3kfresh0');
		const [copy] = copies(requests, COLLECTION.epkRequest);
		await root().putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkRequest,
			rkey: rkeyOf(copy.uri),
			record: { ...copy.value, message: 'For a festival' }
		});
		await root().putSpaceRecord({
			space: thread,
			collection: COLLECTION.bookingStatus,
			rkey: '3kopened',
			record: { ...spaceRecord(thread, ROOT, COLLECTION.bookingStatus, '3kopened')!, note: 'Since' }
		});

		const again = await moveProjects(sources([DJ, PROMOTER], backup), { apply: true });

		expect(again.moves[0].steps).toEqual([`delete ${PROJECT_URI}`]);
		expect(copies(requests, COLLECTION.epkRequest).map(({ value }) => value.message)).toEqual(['For a festival']);
		expect(spaceRecord(thread, ROOT, COLLECTION.bookingStatus, '3kopened')).toMatchObject({ note: 'Since' });
		expect(copies(moderation(), COLLECTION.decision)).toHaveLength(1);
	});

	it("lists a request the root can't write and copies the rest", async () => {
		const { requests, kit } = await seed();
		const ask = { $type: COLLECTION.epkRequest, epk: kit.uri, createdAt: AT };
		const { createdAt: _createdAt, ...undated } = ask;
		// Anyone can write in a request space.
		await t.net.client(PROMOTER).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkRequest,
			rkey: '3kundated',
			record: undated
		});
		const picture = await t.net.client(PROMOTER).uploadBlob(new TextEncoder().encode('me.png'), 'image/png');
		await t.net.client(PROMOTER).putSpaceRecord({
			space: requests,
			collection: COLLECTION.epkRequest,
			rkey: '3kpicture',
			record: { ...ask, picture }
		});

		const result = await moveProjects(sources(), { apply: true });

		expect(copies(epkRequestSpace(ROOT, '3kfresh0'), COLLECTION.epkRequest).map(({ value }) => value)).toEqual([
			expect.objectContaining({ onBehalfOf: FAN })
		]);
		expect(t.net.blobHolders.get(picture.ref.$link)?.has(ROOT)).toBe(false);

		for (const rkey of ['3kundated', '3kpicture'])
			expect(result.moves[0].leftovers).toContain(
				`${requests}/${PROMOTER}/${COLLECTION.epkRequest}/${rkey}: ${PROMOTER}'s to write again, since the root can't write it as it is`
			);
	});

	describe('a press kit draft with photos', () => {
		const backstage = backstageSpace(ROOT, RKEY);
		const moved = backstageSpace(ROOT, '3kfresh0');

		/** DJ's draft with a photo it adds and one it replaces, both in their repo, and CODJ's without any. */
		async function seedDrafts() {
			const { kit } = await seed();
			await root().createSpace({ spaceType: SPACE_TYPE.backstage, skey: RKEY, policy: memberSpacePolicy() });

			const photo = async (name: string) => ({
				image: await t.net.client(DJ).uploadBlob(new TextEncoder().encode(name), 'image/png'),
				alt: name
			});

			const [added, before] = [await photo('added.png'), await photo('before.png')];

			const byWriter = new Map<string, JsonObject>([
				[DJ, { changes: { photos: [added] }, previous: { photos: [before] } }],
				[CODJ, { changes: { title: 'Clubs' } }]
			]);

			for (const [did, fields] of byWriter) {
				await root().putMember({ space: backstage, did, read: true, write: true });
				await t.net.client(did).putSpaceRecord({
					space: backstage,
					collection: COLLECTION.epkDraft,
					rkey: '3kkit',
					record: {
						$type: COLLECTION.epkDraft,
						base: { uri: kit.uri, cid: kit.cid },
						...fields,
						createdAt: AT,
						updatedAt: AT
					}
				});
			}

			return { added, before };
		}

		const drafts = () => copies(moved, COLLECTION.epkDraft).map(({ value }) => value);

		const left = `${backstage}/${DJ}/${COLLECTION.epkDraft}/3kkit: ${DJ}'s draft to save again, since its photos can't be copied`;

		it("is copied with them, into the root's repo", async () => {
			const { added, before } = await seedDrafts();
			const result = await moveProjects(sources(), { apply: true });

			expect(drafts()).toContainEqual(
				expect.objectContaining({
					onBehalfOf: DJ,
					changes: { photos: [added] },
					previous: { photos: [before] }
				})
			);

			for (const { image } of [added, before]) expect(t.net.blobHolders.get(image.ref.$link)?.has(ROOT)).toBe(true);
			expect(result.moves[0].leftovers).not.toContain(left);
		});

		it("is listed when they can't be read, and the other drafts are copied", async () => {
			await seedDrafts();
			const unreadable = { ...sources(), spaceBlob: () => Promise.reject(new Error('down')) };
			const result = await moveProjects(unreadable, { apply: true });

			expect(drafts().map((draft) => draft.onBehalfOf)).toEqual([CODJ]);
			expect(result.moves[0].leftovers).toContain(left);
		});

		it('is listed when its host sends other bytes than it names', async () => {
			const { added } = await seedDrafts();

			const lying = { ...sources(), spaceBlob: async () => new Uint8Array(added.image.size) };
			const result = await moveProjects(lying, { apply: true });

			expect(drafts().map((draft) => draft.onBehalfOf)).toEqual([CODJ]);
			expect(result.moves[0].leftovers).toContain(left);
			expect(t.net.blobHolders.get(added.image.ref.$link)?.has(ROOT)).toBe(false);
		});

		it('is listed on a dry run that finds they cannot be read', async () => {
			await seedDrafts();
			const unreadable = { ...sources(), spaceBlob: () => Promise.reject(new Error('down')) };
			const result = await moveProjects(unreadable, { apply: false });

			expect(result.moves[0].leftovers).toContain(left);
		});
	});

	it('counts only the decisions the root wrote', async () => {
		await seed();
		await t.net.client(FAN).putSpaceRecord({
			space: moderation(),
			collection: COLLECTION.request,
			rkey: '3kfan',
			record: { $type: COLLECTION.request, kind: 'claim', project: PROJECT_URI, createdAt: AT }
		});

		const decision = (did: string, rkey: string) => ({
			space: moderation(),
			collection: COLLECTION.decision,
			record: {
				$type: COLLECTION.decision,
				request: `${moderation()}/${did}/${COLLECTION.request}/${rkey}`,
				requestCid: t.net.spaceRecords.get(`${moderation()}|${did}|${COLLECTION.request}|${rkey}`)!.cid,
				requester: did,
				outcome: 'approved',
				decidedBy: did,
				createdAt: AT
			}
		});

		// CODJ approves their own change; the root approved FAN's claim.
		await t.net.client(CODJ).createSpaceRecord(decision(CODJ, '3krequest'));
		await root().createSpaceRecord(decision(FAN, '3kfan'));

		await moveProjects(sources(), { apply: true });

		expect(
			copies(moderation(), COLLECTION.decision).map(({ value: { requester, outcome } }) => ({ requester, outcome }))
		).toEqual([
			{ requester: FAN, outcome: 'approved' },
			{ requester: CODJ, outcome: 'rejected' }
		]);
	});

	it('declines a request naming who wrote it, whoever it claims to be for', async () => {
		await seed();
		await t.net.client(CODJ).putSpaceRecord({
			space: moderation(),
			collection: COLLECTION.request,
			rkey: '3krequest',
			record: { $type: COLLECTION.request, kind: 'update', project: PROJECT_URI, onBehalfOf: PROMOTER, createdAt: AT }
		});

		await moveProjects(sources(), { apply: true });

		const decisions = t.net
			.spaceRecordsIn(moderation(), ROOT)
			.filter((stored) => stored.uri.includes(COLLECTION.decision));

		expect(decisions.map((stored) => stored.value)).toMatchObject([{ requester: CODJ, outcome: 'rejected' }]);
	});

	it("fills in every field the DJ's profile lacks, and lists the one it holds differently", async () => {
		const { avatar } = await seed();
		const result = await moveProjects(sources(), { apply: true });
		const { tagline, genres, travel, formats, setTypes, setLength, activeSince, capacity, highlights } = FIELDS;
		const { lookingFor, links } = FIELDS;
		const profile = record(DJ, COLLECTION.profile, 'self');

		expect(profile).toMatchObject({
			basics: {
				name: 'Tierney',
				bio: 'My own bio',
				location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' },
				links,
				avatar: { ref: avatar.ref, mimeType: 'image/png' }
			},
			performer: {
				tagline,
				genres,
				travel,
				formats,
				setTypes,
				setLength,
				activeSince,
				capacity,
				highlights,
				lookingFor,
				fees: [{ tier: 'established', label: 'Club nights' }]
			}
		});
		expect(profile?.performer).not.toHaveProperty('mixes');
		// The avatar went into the DJ's own repo, as their PDS needs it to be.
		expect(t.net.blobHolders.get(avatar.ref.$link)?.has(DJ)).toBe(true);
		expect(result.moves[0].leftovers).toContain(
			`${DJ}'s basics.bio: their profile has its own, not the project's "Plays long."`
		);
		expect(result.moves[0].leftovers).toContain(
			`${DJ}'s basics.name: their profile has its own, not the project's "Tierney Cyren"`
		);
	});

	it("writes the project's name to a profile without one", async () => {
		await seed();
		const profile = record(DJ, COLLECTION.profile, 'self')!;
		await t.net.client(DJ).putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: { ...profile, basics: { bio: 'My own bio' } }
		});

		const result = await moveProjects(sources(), { apply: true });

		expect(record(DJ, COLLECTION.profile, 'self')).toMatchObject({ basics: { name: 'Tierney Cyren' } });
		expect(result.moves[0].leftovers.filter((line) => line.includes('basics.name'))).toEqual([]);
	});

	it("carries the languages of the project's and its details' prose to the records it goes to", async () => {
		await seed();
		record(ROOT, PROJECT, RKEY)!.langs = ['de', 'fr', 'nl'];
		// The profile shows what a fee costs, which goes into the details after they moved.
		Object.assign(record(DJ, COLLECTION.profile, 'self')!, {
			performer: { fees: [{ tier: 'headliner', currency: 'EUR', minAmount: 1500 }] },
			langs: ['en', 'de']
		});
		const industry = spaceRecord(spaceUri(ROOT, INDUSTRY_SPACE, 'main'), ROOT, PROJECT_DETAILS, RKEY)!;
		Object.assign(industry, { details: { techRider: '2x CDJ-3000' }, langs: ['pt'] });

		await moveProjects(sources(), { apply: true });

		const details = spaceUri(ROOT, SPACE_TYPE.bookingDetails, '3kfresh0');
		expect(spaceRecord(details, ROOT, COLLECTION.performerDetails, 'self')).toMatchObject({
			details: { techRider: '2x CDJ-3000', fees: [{ tier: 'established' }, { tier: 'headliner' }] },
			langs: ['pt']
		});
		// The profile has a bio of its own, and takes the project's lookingFor.
		expect(record(DJ, COLLECTION.profile, 'self')).toMatchObject({ langs: ['en', 'de', 'fr'] });

		const space = spaceUri(ROOT, SPACE_TYPE.performer, '3kfresh0');
		expect(spaceRecord(space, ROOT, COLLECTION.performer, 'self')).not.toHaveProperty('langs');
	});

	it("leaves a profile's languages as they are when none of the project's prose goes to it", async () => {
		await seed();
		record(ROOT, PROJECT, RKEY)!.langs = ['de'];
		Object.assign(record(DJ, COLLECTION.profile, 'self')!, {
			performer: { lookingFor: 'Garden parties' },
			langs: ['en']
		});

		await moveProjects(sources(), { apply: true });

		expect(record(DJ, COLLECTION.profile, 'self')).toMatchObject({
			performer: { genres: ['techno'] },
			langs: ['en']
		});
	});

	it('lists a DJ whose active project was in Find DJs, saying so on the dry run', async () => {
		await seed();
		const dryRun = await moveProjects(sources(), { apply: false });

		expect(dryRun.moves[0].steps).toContain(`list ${DJ} in Find DJs, as the project was`);
		await moveProjects(sources(), { apply: true });
		expect(record(ROOT, COLLECTION.listingProfile, DJ)).toMatchObject({ subject: DJ });
	});

	it("doesn't list a DJ whose project wasn't active, or who is listed already", async () => {
		await seed();
		await root().putRecord({
			collection: COLLECTION.listingProfile,
			rkey: DJ,
			record: { $type: COLLECTION.listingProfile, subject: DJ, createdAt: AT }
		});

		const listed = await moveProjects(sources(), { apply: false });

		expect(listed.moves[0].steps.filter((line) => line.includes('Find DJs'))).toEqual([]);
		await root().deleteRecord({ collection: COLLECTION.listingProfile, rkey: DJ });
		await root().putRecord({
			collection: PROJECT,
			rkey: RKEY,
			record: { ...record(ROOT, PROJECT, RKEY)!, status: 'paused' }
		});

		const paused = await moveProjects(sources(), { apply: true });

		expect(paused.moves[0].steps.filter((line) => line.includes('Find DJs'))).toEqual([]);
		expect(record(ROOT, COLLECTION.listingProfile, DJ)).toBeUndefined();
	});

	it("moves what a DJ's public fees cost into their booking details with their session, and lists the rest", async () => {
		await seed();

		const levels = [
			{ tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 400, maxAmount: 900 },
			{ tier: 'headliner', currency: 'EUR', minAmount: 1500 }
		];

		for (const did of [PROMOTER, FAN])
			await t.net.client(did).putRecord({
				collection: COLLECTION.profile,
				rkey: 'self',
				record: {
					$type: COLLECTION.profile,
					basics: { name: did },
					performer: { genres: ['house'], fees: levels },
					createdAt: AT,
					updatedAt: AT
				}
			});

		// PROMOTER has a DJ page already; FAN has neither a page nor a session.
		const promoterSpace = await root().createSpace({
			spaceType: SPACE_TYPE.performer,
			skey: '3kpromoter',
			policy: memberSpacePolicy()
		});

		await root().putSpaceRecord({
			space: promoterSpace,
			collection: COLLECTION.performer,
			rkey: 'self',
			record: {
				$type: COLLECTION.performer,
				subject: { $type: `${COLLECTION.performer}#dj`, did: PROMOTER },
				createdAt: AT,
				updatedAt: AT
			}
		});

		const dryRun = await moveProjects(sources(), { apply: false });
		const details = spaceUri(ROOT, SPACE_TYPE.bookingDetails, '3kpromoter');

		expect(dryRun.fees).toEqual([
			{ did: PROMOTER, steps: [`move what ${PROMOTER}'s fees cost into ${details}`], leftovers: [] },
			{
				did: FAN,
				steps: [],
				leftovers: [
					`${FAN}'s fees, theirs to save again once they have a DJ page: ${JSON.stringify([
						{ tier: 'established', currency: 'EUR', label: 'Club nights', minAmount: 400, maxAmount: 900 },
						{ tier: 'headliner', currency: 'EUR', minAmount: 1500 }
					])}`
				]
			}
		]);
		expect(report(dryRun, false)).toContain(`${FAN}'s profile shows what their fees cost`);

		await moveProjects(sources(), { apply: true });

		expect(record(PROMOTER, COLLECTION.profile, 'self')).toMatchObject({
			performer: { genres: ['house'], fees: [{ tier: 'established', label: 'Club nights' }, { tier: 'headliner' }] }
		});
		expect(spaceRecord(details, ROOT, COLLECTION.performerDetails, 'self')).toMatchObject({
			details: { fees: levels }
		});
		expect(record(FAN, COLLECTION.profile, 'self')).toMatchObject({ performer: { fees: levels } });
		expect((await moveProjects(sources(), { apply: true })).fees.map((move) => move.did)).toEqual([FAN]);
	});

	it("puts a DJ's two solo projects in one space, and lists what it can't keep of the second", async () => {
		await seed();
		await root().putRecord({
			collection: PROJECT,
			rkey: '3ksecond',
			record: {
				$type: PROJECT,
				slug: 'tierney-live',
				profile: {
					name: 'Tierney Live',
					kind: 'solo',
					genres: ['house'],
					location: { city: 'Berlin', country: 'DE' },
					fees: [
						{ tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 500 },
						{ tier: 'headliner', currency: 'EUR', minAmount: 1500 }
					]
				},
				managers: [DJ, FAN],
				status: 'active',
				revision: 1,
				createdBy: DJ,
				createdAt: AT,
				updatedAt: AT
			}
		});
		await root().putSpaceRecord({
			space: spaceUri(ROOT, INDUSTRY_SPACE, 'main'),
			collection: PROJECT_DETAILS,
			rkey: '3ksecond',
			record: {
				$type: PROJECT_DETAILS,
				project: `at://${ROOT}/${PROJECT}/3ksecond`,
				details: { bookingEmail: 'live@tierney.test', techRider: 'Two decks' },
				updatedAt: AT
			}
		});

		const { moves } = await moveProjects(sources(), { apply: true });

		expect(moves.map(({ skey }) => skey)).toEqual(['3kfresh0', '3kfresh0']);
		const space = spaceUri(ROOT, SPACE_TYPE.performer, '3kfresh0');
		const details = spaceUri(ROOT, SPACE_TYPE.bookingDetails, '3kfresh0');
		expect(spaceRecord(space, ROOT, COLLECTION.performer, 'self')).toMatchObject({
			formerly: moves.map(({ uri }) => uri)
		});

		for (const did of [CODJ, FAN])
			expect(spaceRecord(space, ROOT, COLLECTION.person, did)).toMatchObject({ role: 'manager' });

		expect(spaceRecord(details, ROOT, COLLECTION.performerDetails, 'self')).toMatchObject({
			details: {
				bookingEmail: 'book@tierney.test',
				techRider: 'Two decks',
				fees: [
					{ tier: 'established', label: 'Club nights', minAmount: 400, maxAmount: 900 },
					{ tier: 'headliner', minAmount: 1500 }
				]
			}
		});
		expect(moves[1].leftovers).toEqual(
			expect.arrayContaining([
				`${details}'s bookingEmail: it has its own, not the project's "live@tierney.test"`,
				expect.stringMatching(/'s fees: it has others for what the project's .*"minAmount":500.* cost$/)
			])
		);
	});

	it("lists a fee amount a DJ's booking details already have another for, before it leaves their profile", async () => {
		await seed();
		const profile = record(DJ, COLLECTION.profile, 'self')!;
		const fees = [{ tier: 'established', label: 'Club nights', currency: 'EUR', minAmount: 500 }];
		await t.net.client(DJ).putRecord({
			collection: COLLECTION.profile,
			rkey: 'self',
			record: { ...profile, performer: { ...jsonObject.parse(profile.performer), fees } }
		});

		const result = await moveProjects(sources(), { apply: true });

		expect(result.fees).toMatchObject([
			{
				did: DJ,
				leftovers: [
					expect.stringMatching(/booking details have others for what their profile showed, .*"minAmount":500/)
				]
			}
		]);
	});

	it('goes by what each repo has now when the directory is behind', async () => {
		await seed();
		const follow = { $type: COLLECTION.follow, subject: PROJECT_URI, createdAt: AT };
		await t.net.client(PROMOTER).putRecord({ collection: COLLECTION.follow, rkey: '3kgone', record: follow });
		await t.net.client(PROMOTER).putRecord({ collection: COLLECTION.follow, rkey: '3kelse', record: follow });
		const levels = [{ tier: 'established', currency: 'EUR', minAmount: 400 }];
		const behind = { $type: COLLECTION.profile, basics: { name: 'P' }, performer: { fees: levels }, createdAt: AT };
		await t.net.client(PROMOTER).putRecord({ collection: COLLECTION.profile, rkey: 'self', record: behind });
		const directory = new Map(t.net.records);
		const stale = { ...sources() };

		stale.publicRecords = async (collection) =>
			directory
				.entries()
				.filter(([stored]) => stored.split('|')[1] === collection)
				.map(([stored, { value }]) => {
					const [did, , rkey] = stored.split('|');

					return { did, collection, rkey, value };
				})
				.toArray();

		// Since the directory read them: unfollowed, followed something else, and the DJ section turned off.
		const other = performerUri(ROOT, { kind: 'dj', did: FAN });
		await t.net.client(PROMOTER).deleteRecord({ collection: COLLECTION.follow, rkey: '3kgone' });
		await t.net.client(PROMOTER).putRecord({
			collection: COLLECTION.follow,
			rkey: '3kelse',
			record: { ...follow, subject: other, langs: ['en'] }
		});
		const { performer: _performer, ...off } = behind;
		await t.net.client(PROMOTER).putRecord({ collection: COLLECTION.profile, rkey: 'self', record: off });

		const result = await moveProjects(stale, { apply: true });

		expect(result.fees).toEqual([]);
		expect(record(PROMOTER, COLLECTION.follow, '3kgone')).toBeUndefined();
		expect(record(PROMOTER, COLLECTION.follow, '3kelse')).toMatchObject({ subject: other, langs: ['en'] });
		expect(record(PROMOTER, COLLECTION.profile, 'self')).toEqual(off);
	});

	describe("without the DJ's session", () => {
		const unset = (leftovers: string[]) =>
			leftovers.flatMap((line) => line.match(/'s (\w+\.\w+), theirs to set/)?.[1] ?? []);

		/** The DJ's profile with every field the project has, some of them their own, saved `updatedAt`. */
		const filled = async (avatar: Awaited<ReturnType<typeof seed>>['avatar'], updatedAt = AT) => {
			const { bio: _bio, location, links, ...performer } = FIELDS;

			await t.net.client(DJ).uploadBlob(t.net.blobs.get(avatar.ref.$link)!.bytes, avatar.mimeType);
			await t.net.client(DJ).putRecord({
				collection: COLLECTION.profile,
				rkey: 'self',
				record: z.record(z.string(), z.json()).parse({
					...record(DJ, COLLECTION.profile, 'self')!,
					basics: { name: 'Tierney Cyren', bio: 'My own bio', location, links, avatar },
					performer: { ...performer, fees: [{ tier: 'established', label: 'Club nights' }] },
					updatedAt
				})
			});
		};

		it("lists the fields the directory's copy of their profile lacks or holds differently", async () => {
			await seed();
			const { leftovers } = (await moveProjects(sources([PROMOTER]), { apply: false })).moves[0];

			expect(unset(leftovers).sort()).toEqual(
				[
					'performer.tagline',
					'performer.genres',
					'performer.travel',
					'performer.formats',
					'performer.setTypes',
					'performer.setLength',
					'performer.activeSince',
					'performer.capacity',
					'performer.highlights',
					'performer.lookingFor',
					'performer.fees',
					'basics.location',
					'basics.links',
					'basics.avatar'
				].sort()
			);
			expect(leftovers).toContain(
				`${DJ}'s performer.tagline, theirs to set on their profile before the move: "Late-night techno"`
			);
			expect(leftovers).toContain(`${DJ}'s basics.bio: their profile has its own, not the project's "Plays long."`);
		});

		it('refuses to move anything while their profile lacks a field, before it writes', async () => {
			await seed();
			const before = snapshot();

			await expect(moveProjects(sources([PROMOTER]), { apply: true })).rejects.toThrow(
				/^Nothing was written: .*performer\.tagline/s
			);
			expect(snapshot()).toBe(before);
			expect(saved).toEqual([]);
		});

		it('refuses when the directory has no profile of theirs', async () => {
			await seed();
			await t.net.client(DJ).deleteRecord({ collection: COLLECTION.profile, rkey: 'self' });
			const before = snapshot();

			await expect(moveProjects(sources([PROMOTER]), { apply: true })).rejects.toThrow(/^Nothing was written: /);
			expect(snapshot()).toBe(before);
		});

		it('moves it once their profile has every field, whatever it holds in them', async () => {
			const { avatar } = await seed();
			await filled(avatar);

			const { moves } = await moveProjects(sources([PROMOTER]), { apply: true });

			expect(unset(moves[0].leftovers)).toEqual([]);
			expect(moves[0].leftovers).toContain(
				`${DJ}'s basics.bio: their profile has its own, not the project's "Plays long."`
			);
			expect(record(ROOT, PROJECT, RKEY)).toBeUndefined();
		});

		it("refuses when the directory's copy is older than the project", async () => {
			const { avatar } = await seed();
			await filled(avatar, '2026-10-31T23:59:59.000Z');
			const before = snapshot();

			await expect(moveProjects(sources([PROMOTER]), { apply: true })).rejects.toThrow(
				/^Nothing was written: .*older than the project/s
			);
			expect(snapshot()).toBe(before);
			expect((await moveProjects(sources([PROMOTER]), { apply: false })).moves[0].leftovers).toContain(
				`${DJ}'s profile: the directory's copy is older than the project, so save the profile once more before the move`
			);
		});
	});

	it('says what it looked through, and whose planners it read', async () => {
		await seed();
		const result = await moveProjects(sources(), { apply: false });
		const lines = report(result, false);

		expect(result.looked).toMatchObject({
			projects: 1,
			public: { [COLLECTION.show]: 1, [COLLECTION.follow]: 2, [COLLECTION.profile]: 1 },
			planners: 2
		});
		expect(result.looked.spaces.size).toBeGreaterThan(2);
		expect(result.looked.spaceRecords).toBeGreaterThan(2);
		expect(lines).toContain(
			"Read the planners of 2 accounts. Nobody else's can be read, so a save or lineup slot there that names a project isn't listed."
		);
	});

	it('saves the whole project, with its mixes, before it deletes any', async () => {
		await seed();
		const performer = performerUri(ROOT, { kind: 'dj', did: DJ });
		const project = structuredClone(record(ROOT, PROJECT, RKEY));
		await moveProjects(sources(), { apply: true });

		expect(saved).toEqual([
			{
				mixes: {
					[PROJECT_URI]: {
						performer,
						project,
						mixes: [{ title: 'Late Room', url: 'https://soundcloud.com/tierney/late-room' }],
						blobs: expect.any(Object)
					}
				},
				projectThere: true
			}
		]);
		expect(record(ROOT, PROJECT, RKEY)).toBeUndefined();
	});

	it('saves the bytes of every blob a project names, which its PDS drops with the project', async () => {
		await seed();
		const tracklist = await root().uploadBlob(new TextEncoder().encode('{"tracks":[]}'), 'application/json');
		const project = record(ROOT, PROJECT, RKEY)!;
		const profile = jsonObject.parse(project.profile);
		const mixes = [{ title: 'Late Room', url: 'https://soundcloud.com/tierney/late-room', tracklist }];
		await root().putRecord({
			collection: PROJECT,
			rkey: RKEY,
			record: { ...project, profile: { ...profile, mixes: z.json().parse(mixes) } }
		});

		await moveProjects(sources(), { apply: true });

		const kept = Object.values(saved[0].mixes[PROJECT_URI].blobs).map((bytes) =>
			Buffer.from(bytes, 'base64').toString()
		);

		expect(kept.toSorted()).toEqual(['tierney.png', '{"tracks":[]}']);
	});

	it("keeps the project when a blob it names can't be read", async () => {
		await seed();
		const failing = { ...sources(), rootBlob: () => Promise.reject(new Error('BlobNotFound')) };

		await expect(moveProjects(failing, { apply: true })).rejects.toThrow('BlobNotFound');
		expect(saved).toEqual([]);
		expect(record(ROOT, PROJECT, RKEY)).toMatchObject({ slug: 'tierney-cyren' });
	});

	describe("a session that can't open spaces, as an app password's", () => {
		/** The promoter's session with every read of a space refused as its PDS refuses an app password's. */
		const refused = () => {
			const all = sources();
			const client = all.sessions.get(PROMOTER)!;

			const refuse = async () => {
				throw new XRPCError(400, 'InvalidToken', 'Bad token scope');
			};

			return {
				...all,
				sessions: new Map([
					...all.sessions,
					[PROMOTER, Object.assign(client, { getSpaceRecord: refuse, listSpaceRecords: refuse })]
				])
			};
		};

		it.each([false, true])("lists the planner and thread it couldn't read (apply: %s)", async (apply) => {
			await seed();

			const thread = spaceUri(ROOT, SPACE_TYPE.booking, '3kthread');
			await root().putMember({ space: thread, did: PROMOTER, read: true, write: true });

			await t.net.client(PROMOTER).putSpaceRecord({
				space: thread,
				collection: COLLECTION.bookingInquiry,
				rkey: '3kinquiry',
				record: { $type: COLLECTION.bookingInquiry, project: PROJECT_URI, createdAt: AT }
			});

			const { moves } = await moveProjects(refused(), { apply });

			expect(moves[0].leftovers).toEqual(
				expect.arrayContaining([
					expect.stringMatching(new RegExp(`^${PROMOTER}'s planner: couldn't be read .*Bad token scope`)),
					expect.stringMatching(/\/did:plc:promoter\/.*couldn't be read .*Bad token scope/)
				])
			);
			expect(record(ROOT, PROJECT, RKEY) === undefined).toBe(apply);
		});
	});

	describe("a solo project's DJ", () => {
		/** The project's managers' requests, by who wrote them, how they said they're connected, and the root's answer. */
		const claimedBy = async (claims: [did: string, relationship: string, outcome?: string][]) => {
			for (const [i, [did, relationship, outcome = 'approved']] of claims.entries()) {
				const { uri } = await t.net.client(did).putSpaceRecord({
					space: moderation(),
					collection: COLLECTION.request,
					rkey: `3kclaim${i}`,
					record: {
						$type: COLLECTION.request,
						kind: 'claim',
						project: PROJECT_URI,
						claim: { relationship, evidence: 'Me' },
						createdAt: AT
					}
				});

				await root().createSpaceRecord({
					space: moderation(),
					collection: COLLECTION.decision,
					record: { $type: COLLECTION.decision, request: uri, outcome, project: PROJECT_URI, createdAt: AT }
				});
			}
		};

		const change = async (fields: { createdBy: string }) =>
			root().putRecord({
				collection: PROJECT,
				rkey: RKEY,
				record: jsonObject.parse({ ...record(ROOT, PROJECT, RKEY), ...fields })
			});

		it('is the manager who claimed it as themselves, not the agent who created it', async () => {
			await seed();
			await change({ createdBy: CODJ });
			await claimedBy([
				[CODJ, 'agent'],
				[DJ, 'self']
			]);

			const { moves } = await moveProjects(sources(), { apply: true });

			expect(moves[0]).toMatchObject({ dj: DJ });
			const space = spaceUri(ROOT, SPACE_TYPE.performer, '3kfresh0');
			expect(spaceRecord(space, ROOT, COLLECTION.person, CODJ)).toMatchObject({ role: 'manager' });
		});

		it("isn't someone whose claim was turned down", async () => {
			await seed();
			await claimedBy([[CODJ, 'self', 'rejected']]);

			expect((await moveProjects(sources(), { apply: true })).moves[0]).toMatchObject({ dj: DJ });
		});

		it("isn't guessed: a project nobody claimed as themselves or created is skipped and kept", async () => {
			await seed();
			await change({ createdBy: ROOT });

			expect(await moveProjects(sources(), { apply: true })).toMatchObject({ moves: [] });
			expect(record(ROOT, PROJECT, RKEY)).toMatchObject({ slug: 'tierney-cyren' });
		});
	});

	it.each(['duo', 'group', 'collective', 'live'])(
		"skips and keeps a %s project, which it can't turn into a DJ",
		async (kind) => {
			await seed();
			const profile = { name: 'Neon Crew', kind, genres: [], location: { city: 'Leipzig', country: 'DE' } };
			await root().putRecord({
				collection: PROJECT,
				rkey: RKEY,
				record: jsonObject.parse({ ...record(ROOT, PROJECT, RKEY), profile })
			});

			expect(await moveProjects(sources(), { apply: true })).toMatchObject({ moves: [], written: 0 });
			expect(record(ROOT, PROJECT, RKEY)).toMatchObject({ slug: 'tierney-cyren' });
		}
	);

	it("keeps the project when the mixes can't be saved", async () => {
		await seed();
		const failing = { ...sources(), saveMixes: () => Promise.reject(new Error('disk full')) };

		await expect(moveProjects(failing, { apply: true })).rejects.toThrow('disk full');
		expect(record(ROOT, PROJECT, RKEY)).toMatchObject({ slug: 'tierney-cyren' });
	});

	it('saves no mixes on a dry run', async () => {
		await seed();
		await moveProjects(sources(), { apply: false });

		expect(saved).toEqual([]);
	});

	it('writes nothing on a second run', async () => {
		await seed();
		await moveProjects(sources(), { apply: true });
		const before = snapshot();
		const again = await moveProjects(sources(), { apply: true });

		expect(again).toMatchObject({ moves: [], written: 0 });
		expect(snapshot()).toBe(before);
	});

	it('finishes a run that stopped before deleting the project, adopting the space it made', async () => {
		await seed();
		await moveProjects(sources(), { apply: true });
		// The project as it was, as if the run had stopped before its last step.
		await root().putRecord({
			collection: PROJECT,
			rkey: RKEY,
			record: {
				$type: PROJECT,
				slug: 'tierney-cyren',
				profile: { name: 'Tierney Cyren', kind: 'solo', genres: [], location: { city: 'Berlin', country: 'DE' } },
				managers: [DJ, CODJ],
				status: 'active',
				revision: 3,
				createdBy: DJ,
				createdAt: AT,
				updatedAt: AT
			}
		});

		const again = await moveProjects(sources(), { apply: true });

		expect(again.moves[0]).toMatchObject({ skey: '3kfresh0', steps: [`delete ${PROJECT_URI}`] });
		expect(record(ROOT, PROJECT, RKEY)).toBeUndefined();
	});

	it("keeps no log for a DJ's own space", async () => {
		await seed();
		await moveProjects(sources(), { apply: true });
		const space = spaceUri(ROOT, SPACE_TYPE.performer, '3kfresh0');

		expect(t.net.spaceRecordsIn(space, ROOT).filter((stored) => stored.uri.includes(COLLECTION.attribution))).toEqual(
			[]
		);
	});
});
