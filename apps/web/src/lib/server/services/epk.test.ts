import { XRPCError } from '@atproto/api';
import { TID } from '@atproto/common-web';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type EpkAccess, type EpkView, MAX_EPKS_PER_PERFORMER } from '#lib/epk.ts';
import { followSchema } from '#lib/epk-schema.ts';
import { BSKY_FOLLOW, COLLECTION, EPK_CONTENT_KEY, SPACE_TYPE } from '#lib/nsid.ts';
import { isValidDid, isValidRecordKey } from '@atproto/syntax';
import { RecordValidationError, TOO_DEEP } from '../atproto/lexicons';
import { memberSpacePolicy } from '../atproto/repo-client';
import { backstageSpace, epkRequestSpace, epkSpace } from '../atproto/spaces';
import { ensureRootSpaces } from '../bootstrap';
import { ForbiddenError, UserError } from '../core';
import { HappyViewClient, HappyViewError } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { ROOT } from '../testing/core';
import { listedDj } from '../testing/performers';
import { EpkService, grantKey } from './epk';
import {
	ADMIN,
	CODJ,
	DJ,
	FRIEND,
	NO_SPACES,
	PROMOTER,
	preset,
	pressKitServices,
	STRANGER,
	values
} from '../testing/press-kits';

describe('EpkService', () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;

	beforeEach(async () => {
		f = await pressKitServices();

		for (const sender of [PROMOTER, FRIEND]) await f.t.turnOn(sender, 'promoter');
	});
	afterEach(async () => {
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	/** A promoter with a booking thread with the performer `uri`. */
	const book = async (did: string, uri: string) => {
		const actor = await f.t.viewer(did);
		await f.t.bookings.start({ actor, performerUri: uri, show: { title: 'Night' }, message: 'Hi' });
	};

	/** `did` with the promoter section of their profile on. */
	const promoter = async (did: string) =>
		f.t.profiles.save(await f.t.viewer(did), {
			basics: { name: 'Booker' },
			promoter: {},
			avatar: 'keep',
			swap: null
		});

	/**
	 * Has the space host refuse records of `collection`, as it does decisions before their lexicon is published. Returns
	 * the undo.
	 */
	const refuseRecords = (collection: string = COLLECTION.epkDecision) => {
		const { root } = f.t.core;

		f.t.core.root = async () => {
			const client = await root();
			const apply = client.applySpaceWrites.bind(client);

			client.applySpaceWrites = async (space, writes) => {
				if (writes.some((write) => write.collection === collection))
					throw new XRPCError(400, 'InvalidRequest', `Unknown collection: ${collection}`);

				return apply(space, writes);
			};

			return client;
		};

		return () => {
			f.t.core.root = root;
		};
	};

	const requestSpace = () => epkRequestSpace(ROOT, f.team.key!);

	/** Another DJ's space key, with STRANGER as that DJ. */
	const otherDj = async () => {
		await listedDj(f.t, ADMIN, STRANGER, { name: 'Squat' });

		return (await f.t.teams.ensureDjSpace(await f.t.viewer(STRANGER), STRANGER)).key!;
	};

	/** The grant the root wrote for `did` to see `epk`, in the performer's request space. */
	const grantOf = (epk: EpkView, did: string) =>
		f.t.net.spaceRecords.get(`${requestSpace()}|${ROOT}|${COLLECTION.epkGrant}|${grantKey(epk.rkey, did)}`)?.value;

	it("publishes press kits naming the performer in the root's repo, with the rest in a root-owned space each", async () => {
		const clubs = await f.publish(DJ);
		const festivals = await f.publish(CODJ, { title: 'Festivals' });

		expect((await f.t.epks.forTeam(f.team)).map((epk) => epk.record.title)).toEqual(['Festivals', 'Clubs']);
		expect([clubs.did, clubs.space]).toEqual([ROOT, `at:space/${ROOT}/${SPACE_TYPE.epk}/${clubs.rkey}`]);
		expect(clubs.space).not.toBe(festivals.space);

		const published = f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${clubs.rkey}`)!.value;
		expect(published).toMatchObject({ performer: f.team.uri, mixes: [{ title: 'Public mix' }] });
		expect(published).not.toHaveProperty('project');
		expect(JSON.stringify(published)).not.toContain('book@dj.test');

		const content = f.t.net.spaceRecords.get(`${clubs.space}|${ROOT}|${COLLECTION.epkContent}|${EPK_CONTENT_KEY}`);
		expect(content?.value).toMatchObject({ bio: 'The long bio', contact: { email: 'book@dj.test' } });
		expect(Object.fromEntries(f.t.net.spaces.get(clubs.space)!.members)).toEqual({
			[DJ]: { read: true, write: false },
			[CODJ]: { read: true, write: false }
		});
		// Only the root writes there: requests go into the performer's request space.
		expect(f.t.net.spaces.get(clubs.space)?.policy).toEqual(memberSpacePolicy());
		expect(f.t.net.spaces.has(requestSpace())).toBe(false);
	});

	it('finds a press kit by its performer and key, or by its key alone', async () => {
		const epk = await f.publish(DJ);

		expect((await f.t.epks.get(f.team, epk.rkey))?.epk.uri).toBe(epk.uri);
		expect(await f.t.epks.get(f.team, 'not-a-key')).toBeNull();
		expect((await f.t.epks.byKey(epk.rkey))?.owner.uri).toBe(f.team.uri);
		expect(await f.t.epks.byKey('not-a-key')).toBeNull();
		expect(await f.t.epks.byKey(TID.nextStr())).toBeNull();

		// Another performer's press kits aren't these.
		await listedDj(f.t, ADMIN, STRANGER, { name: 'Elsewhere' });
		expect(await f.t.epks.get(await f.t.teams.forDj(STRANGER), epk.rkey)).toBeNull();
	});

	it(`caps a performer at ${MAX_EPKS_PER_PERFORMER} press kits`, async () => {
		for (let n = 0; n < MAX_EPKS_PER_PERFORMER; n++) await f.publish(n % 2 ? DJ : CODJ, { title: `Kit ${n}` });

		await expect(f.publish(CODJ, { title: 'One too many' })).rejects.toThrow(/at most 20 press kits/);
		expect(await f.t.epks.forTeam(f.team)).toHaveLength(MAX_EPKS_PER_PERFORMER);
	});

	it('names the language of the message a request to see the private part comes with', async () => {
		const epk = await f.publish(DJ);

		await f.t.epks.request(await f.t.viewer(STRANGER), f.kit(epk), { message: 'For a feature' });

		expect(f.t.net.spaceRecordsIn(requestSpace(), STRANGER).map(({ value }) => value.langs)).toEqual([['en']]);
	});

	it('keeps the private part from people until someone who manages it approves them, and the root writes the grant', async () => {
		const epk = await f.publish(DJ);
		const kit = f.kit(epk);
		const stranger = await f.t.viewer(STRANGER);

		expect(await f.t.epks.accessState(kit, null)).toEqual({ kind: 'signedOut', rule: 'review' });
		expect(await f.t.epks.accessState(kit, stranger)).toEqual({ kind: 'canAsk', rule: 'review' });
		expect(await f.t.epks.accessState(kit, await f.t.viewer(CODJ))).toEqual({ kind: 'manager' });

		expect((await f.t.epks.request(stranger, kit, { message: 'For a feature' })).kind).toBe('pending');
		const [request] = await f.t.epks.requests(epk);
		expect(request).toMatchObject({ message: 'For a feature', status: 'pending', rule: 'review' });
		expect(f.t.net.spaceRecordsIn(requestSpace(), STRANGER)).toHaveLength(1);
		expect(f.t.net.spaceRecordsIn(epk.space, STRANGER)).toEqual([]);

		await expect(f.t.epks.decide(stranger, kit, request.uri, 'approve')).rejects.toBeInstanceOf(ForbiddenError);
		// The manager who didn't make it answers just the same.
		await f.t.epks.decide(await f.t.viewer(CODJ), kit, request.uri, 'approve');

		expect((await f.t.epks.accessState(kit, stranger)).kind).toBe('granted');
		expect(grantOf(epk, STRANGER)).toMatchObject({
			subject: STRANGER,
			epk: epk.uri,
			via: 'approved',
			request: request.uri
		});
		expect(f.t.net.spaces.get(epk.space)?.members.get(STRANGER)).toEqual({ read: true, write: false });
		// Those let in read the press kit's space, which holds the private part and nothing about anyone else.
		expect(f.t.net.spaceRecordsIn(epk.space).map((record) => record.uri.split('/').at(-2))).toEqual([
			COLLECTION.epkContent
		]);
		// Being let in doesn't let them read anyone's request, their own included: only the managers read those.
		expect(Object.fromEntries(f.t.net.spaces.get(requestSpace())!.members)).toEqual({
			[DJ]: { read: true, write: false },
			[CODJ]: { read: true, write: false }
		});
		expect(f.t.net.spaces.get(requestSpace())?.policy).toEqual(memberSpacePolicy({ publicWrite: true }));
		expect((await f.t.epks.content(epk))?.techRider).toBe('2x CDJ-3000');
		expect(await f.t.epks.request(stranger, kit, {})).toMatchObject({ kind: 'granted' });
	});

	it('reads the private part as none when the space host serves it too deep to read', async () => {
		const epk = await f.publish(DJ);
		// What the real reader throws for a record nested deeper than 32 levels.
		f.t.core.spaceReader = {
			...f.t.core.spaceReader,
			get: async () => {
				throw new RecordValidationError(COLLECTION.epkContent, TOO_DEEP);
			}
		};

		expect(await f.t.epks.content(epk)).toBeNull();
	});

	it('passes on a failure to read the private part, rather than taking it for missing', async () => {
		const epk = await f.publish(DJ);
		const down = new Error('space host unreachable');
		f.t.core.spaceReader = {
			...f.t.core.spaceReader,
			get: async () => {
				throw down;
			}
		};

		await expect(f.t.epks.content(epk)).rejects.toBe(down);
	});

	it('approves at once when the rules say so', async () => {
		const epk = await f.publish(DJ, { access: preset('open') });

		expect((await f.t.epks.request(await f.t.viewer(STRANGER), f.kit(epk), {})).kind).toBe('granted');
		expect(grantOf(epk, STRANGER)?.via).toBe('auto');
		expect(await f.t.epks.requests(epk)).toEqual([]);
	});

	it("lets nobody in when the space host refuses the decision, so approving again works once it doesn't", async () => {
		// Arrange
		const epk = await f.publish(DJ);
		const kit = f.kit(epk);
		const stranger = await f.t.viewer(STRANGER);
		await f.t.epks.request(stranger, kit, {});
		const [request] = await f.t.epks.requests(epk);
		const accept = refuseRecords();

		// Act
		const refused = f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'approve');

		// Assert
		await expect(refused).rejects.toThrow(/Unknown collection/);
		expect({
			state: (await f.t.epks.accessState(kit, stranger)).kind,
			grant: grantOf(epk, STRANGER),
			member: f.t.net.spaces.get(epk.space)?.members.has(STRANGER)
		}).toEqual({ state: 'pending', grant: undefined, member: false });
		accept();
		await f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'approve');
		expect((await f.t.epks.accessState(kit, stranger)).kind).toBe('granted');
	});

	it("leaves a request for the managers when the space host refuses its automatic approval's decision", async () => {
		const epk = await f.publish(DJ, { access: preset('open') });
		refuseRecords();

		await expect(f.t.epks.request(await f.t.viewer(STRANGER), f.kit(epk), {})).rejects.toThrow(/Unknown collection/);

		expect(grantOf(epk, STRANGER)).toBeUndefined();
		expect((await f.t.epks.requests(epk)).map(({ status }) => status)).toEqual(['pending']);
	});

	/** A Bluesky follow of `subject` in `did`'s repo, which Jetstream brings HappyView. */
	const follow = (did: string, subject: string) =>
		f.t.net.client(did).createRecord({
			collection: BSKY_FOLLOW,
			record: { $type: BSKY_FOLLOW, subject, createdAt: '2026-01-01T00:00:00Z' }
		});

	/** Whom HappyView keeps `did` following. */
	const followed = async (did: string) =>
		(await f.t.indexedRepo.listAll(did, BSKY_FOLLOW))
			.map(({ value }) => followSchema.parse(value).subject)
			.toSorted((a, b) => a.localeCompare(b));

	it('reads each audience from bookings with the performer, promoter profiles and its follows', async () => {
		const access: EpkAccess = { bookedWith: 'auto', following: 'auto', promoters: 'review', anyone: 'none' };
		// From before any press kit read follows, so HappyView turned it away then.
		await follow(DJ, NO_SPACES);
		expect(await followed(DJ)).toEqual([]);
		const kit = f.kit(await f.publish(DJ, { access }));
		// The performer's first press kit that reads follows has HappyView re-read them.
		await vi.waitFor(async () => expect(await followed(DJ)).toEqual([NO_SPACES]));

		const elsewhere = await listedDj(f.t, ADMIN, STRANGER, { name: 'Elsewhere' });
		await book(PROMOTER, elsewhere);
		await book(FRIEND, f.team.uri);
		await promoter(ADMIN);

		expect(await f.t.epks.ruleForViewer(kit, FRIEND)).toBe('auto');
		expect(await f.t.epks.ruleForViewer(kit, NO_SPACES)).toBe('auto');
		// A promoter is whoever has the promoter section on, which sending an inquiry already needs.
		expect(await f.t.epks.ruleForViewer(kit, PROMOTER)).toBe('review');
		expect(await f.t.epks.ruleForViewer(kit, ADMIN)).toBe('review');
		// A DJ who was only booked, by someone else, is in no audience.
		expect(await f.t.epks.ruleForViewer(kit, STRANGER)).toBe('none');
		expect(await f.t.epks.accessState(kit, await f.t.viewer(STRANGER))).toEqual({ kind: 'closed' });
		await expect(f.t.epks.request(await f.t.viewer(STRANGER), kit, {})).rejects.toBeInstanceOf(UserError);
	});

	it("keeps only the follows its press kits read: the DJ's own, never their managers'", async () => {
		await f.publish(DJ, { access: preset('review') });
		await follow(CODJ, FRIEND);
		expect(await followed(CODJ)).toEqual([]);

		await f.publish(CODJ, { access: { ...preset('review'), following: 'auto' } });
		expect(await f.t.epks.followReaders()).toEqual([DJ]);
	});

	it('takes no requests when nobody can ask, but anyone who manages it can add and remove people', async () => {
		const epk = await f.publish(DJ, { access: preset('closed') });
		const kit = f.kit(epk);

		expect(await f.t.epks.accessState(kit, null)).toEqual({ kind: 'closed' });
		await f.t.epks.invite(await f.t.viewer(CODJ), kit, FRIEND);
		expect(grantOf(epk, FRIEND)?.via).toBe('invited');
		expect((await f.t.epks.grants(epk)).map((grant) => grant.via)).toEqual(['invited']);
		await expect(f.t.epks.invite(await f.t.viewer(CODJ), kit, 'nobody.test')).rejects.toThrow(/Couldn't find @nobody/);
		await expect(f.t.epks.invite(await f.t.viewer(CODJ), kit, DJ)).rejects.toThrow(/already see/);

		await f.t.epks.revoke(await f.t.viewer(DJ), kit, FRIEND);
		expect(grantOf(epk, FRIEND)).toBeUndefined();
		expect(f.t.net.spaces.get(epk.space)?.members.has(FRIEND)).toBe(false);
		expect(await f.t.epks.accessState(kit, await f.t.viewer(FRIEND))).toEqual({ kind: 'closed' });
	});

	it('refuses someone who stopped managing its press kits', async () => {
		const kit = f.kit(await f.publish(DJ, { access: preset('closed') }));
		await f.removePerson(CODJ);

		await expect(f.t.epks.invite(await f.t.viewer(CODJ), kit, FRIEND)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(f.t.epks.remove(await f.t.viewer(CODJ), kit)).rejects.toBeInstanceOf(ForbiddenError);
	});

	it('tells someone who was declined, and lets nobody ask twice', async () => {
		const kit = f.kit(await f.publish(DJ));
		const stranger = await f.t.viewer(STRANGER);

		await f.t.epks.request(stranger, kit, {});
		await expect(f.t.epks.request(stranger, kit, {})).rejects.toThrow(/already asked/);
		const [request] = await f.t.epks.requests(kit.epk);
		await expect(f.t.epks.decide(await f.t.viewer(DJ), kit, 'at://missing', 'decline')).rejects.toThrow(
			/does not exist/
		);
		await f.t.epks.decide(await f.t.viewer(CODJ), kit, request.uri, 'decline');

		expect(await f.t.epks.accessState(kit, stranger)).toEqual({ kind: 'declined' });
		await expect(f.t.epks.request(stranger, kit, {})).rejects.toThrow(/didn't share/);
		await expect(f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'approve')).rejects.toThrow(
			/already been answered/
		);
	});

	/** The root's decisions in the request space. */
	const rootDecisions = () =>
		f.t.net.spaceRecordsIn(requestSpace(), ROOT).filter((record) => record.uri.includes(COLLECTION.epkDecision));

	/** A request STRANGER wrote into the request space outside this app, as the sync indexes it. */
	const askedElsewhere = (kit: ReturnType<typeof f.kit>, rkey: string) =>
		f.t.epks.indexRequest({
			space: requestSpace(),
			uri: `${requestSpace()}/${STRANGER}/${COLLECTION.epkRequest}/${rkey}`,
			repoDid: STRANGER,
			value: { epk: kit.epk.uri, createdAt: new Date().toISOString() }
		});

	it('takes one answer when two managers answer a request at once', async () => {
		// Arrange
		const kit = f.kit(await f.publish(DJ));
		const stranger = await f.t.viewer(STRANGER);
		await f.t.epks.request(stranger, kit, {});
		const [request] = await f.t.epks.requests(kit.epk);
		const [dj, codj] = [await f.t.viewer(DJ), await f.t.viewer(CODJ)];
		const { root } = f.t.core;
		const writing = Promise.withResolvers<void>();
		const written = Promise.withResolvers<void>();
		const secondWrite = Promise.withResolvers<void>();
		let writes = 0;

		// The first answer's write waits, after it found the request pending, until the second answer has gone as far
		// as it can.
		f.t.core.root = async () => {
			const client = await root();
			const apply = client.applySpaceWrites.bind(client);

			client.applySpaceWrites = async (space, batch) => {
				writes += 1;

				if (writes === 1) {
					writing.resolve();
					await written.promise;
				} else secondWrite.resolve();

				return apply(space, batch);
			};

			return client;
		};

		// Act
		const approving = f.t.epks.decide(dj, kit, request.uri, 'approve');
		await writing.promise;
		const declining = f.t.epks.decide(codj, kit, request.uri, 'decline');
		await Promise.race([secondWrite.promise, new Promise((resolve) => setImmediate(resolve))]);
		written.resolve();
		const answers = await Promise.allSettled([approving, declining]);
		f.t.core.root = root;

		// Assert
		expect(answers).toMatchObject([
			{ status: 'fulfilled' },
			{ status: 'rejected', reason: { message: 'That request has already been answered' } }
		]);
		expect(rootDecisions().map(({ value }) => value.outcome)).toEqual(['approved']);
		expect((await f.t.epks.accessState(kit, stranger)).kind).toBe('granted');
	});

	it('writes neither the decision nor the grant when the space host refuses the grant', async () => {
		const kit = f.kit(await f.publish(DJ));
		const stranger = await f.t.viewer(STRANGER);
		await f.t.epks.request(stranger, kit, {});
		const [request] = await f.t.epks.requests(kit.epk);
		const accept = refuseRecords(COLLECTION.epkGrant);

		await expect(f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'approve')).rejects.toThrow(
			/Unknown collection/
		);

		expect({ state: (await f.t.epks.accessState(kit, stranger)).kind, decisions: rootDecisions() }).toEqual({
			state: 'pending',
			decisions: []
		});
		accept();
		await f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'approve');
		expect((await f.t.epks.accessState(kit, stranger)).kind).toBe('granted');
	});

	it("lets someone in when they couldn't join the press kit's space, and the next sync adds them", async () => {
		// Arrange
		const epk = await f.publish(DJ);
		const kit = f.kit(epk);
		const stranger = await f.t.viewer(STRANGER);
		await f.t.epks.request(stranger, kit, {});
		const [request] = await f.t.epks.requests(epk);
		const { root } = f.t.core;

		f.t.core.root = async () => {
			const client = await root();
			client.putMember = async () => {
				throw new XRPCError(503, 'Unavailable', 'space host is down');
			};

			return client;
		};

		// Act
		await f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'approve');
		f.t.core.root = root;

		// Assert
		expect({
			state: (await f.t.epks.accessState(kit, stranger)).kind,
			grant: grantOf(epk, STRANGER)?.request,
			member: f.t.net.spaces.get(epk.space)?.members.has(STRANGER)
		}).toEqual({ state: 'granted', grant: request.uri, member: false });
		await f.t.sharedSpaces.reconcile();
		expect(f.t.net.spaces.get(epk.space)?.members.get(STRANGER)).toEqual({ read: true, write: false });
	});

	it("keeps someone removed while a sync runs out of the press kit's space", async () => {
		// Arrange
		const epk = await f.publish(DJ);
		const kit = f.kit(epk);
		await f.t.epks.invite(await f.t.viewer(DJ), kit, FRIEND);
		const dj = await f.t.viewer(DJ);
		const { root } = f.t.core;
		const listing = Promise.withResolvers<void>();
		const listed = Promise.withResolvers<void>();
		let lists = 0;

		// The sync's read of the press kit space's members waits, after it read the grants, until the removal has gone as
		// far as it can.
		f.t.core.root = async () => {
			const client = await root();
			const list = client.listMembers.bind(client);

			client.listMembers = async (space) => {
				if (space === epk.space && ++lists === 1) {
					listing.resolve();
					await listed.promise;
				}

				return list(space);
			};

			return client;
		};

		// Act
		const syncing = f.t.sharedSpaces.reconcile();
		await listing.promise;
		const revoking = f.t.epks.revoke(dj, kit, FRIEND);
		await new Promise((resolve) => setImmediate(resolve));
		listed.resolve();
		await Promise.all([syncing, revoking]);
		f.t.core.root = root;

		// Assert
		expect({ grant: grantOf(epk, FRIEND), member: f.t.net.spaces.get(epk.space)?.members.has(FRIEND) }).toEqual({
			grant: undefined,
			member: false
		});
	});

	it('declines a request someone declined writes outside this app, before or after the decline', async () => {
		const kit = f.kit(await f.publish(DJ));
		const stranger = await f.t.viewer(STRANGER);
		await f.t.epks.request(stranger, kit, {});
		const [request] = await f.t.epks.requests(kit.epk);
		await askedElsewhere(kit, '3before');

		await f.t.epks.decide(await f.t.viewer(DJ), kit, request.uri, 'decline');
		await askedElsewhere(kit, '3after');

		expect(await f.t.epks.waiting(f.team)).toEqual([]);
		expect((await f.t.epks.requests(kit.epk)).map(({ status }) => status)).toEqual([
			'declined',
			'declined',
			'declined'
		]);
		expect(await f.t.epks.accessState(kit, stranger)).toEqual({ kind: 'declined' });
	});

	it("records every answer to a request as the root's decision in the request space, and an invite as none", async () => {
		const kit = f.kit(await f.publish(DJ));
		const open = f.kit(await f.publish(DJ, { title: 'Open', access: preset('open') }));
		await f.t.epks.request(await f.t.viewer(STRANGER), kit, {});
		await f.t.epks.request(await f.t.viewer(PROMOTER), kit, {});
		await f.t.epks.request(await f.t.viewer(NO_SPACES), open, {});
		const asked = await f.t.db.selectFrom('epkRequest').select(['uri', 'requesterDid']).execute();
		const uriOf = (did: string) => asked.find((request) => request.requesterDid === did)!.uri;
		await f.t.epks.decide(await f.t.viewer(CODJ), kit, uriOf(STRANGER), 'decline');
		await f.t.epks.decide(await f.t.viewer(DJ), kit, uriOf(PROMOTER), 'approve');
		await f.t.epks.invite(await f.t.viewer(DJ), kit, FRIEND);

		const decisions = f.t.net
			.spaceRecordsIn(requestSpace(), ROOT)
			.filter((record) => record.uri.includes(COLLECTION.epkDecision))
			.map(({ value }) => value);

		expect(decisions).toHaveLength(3);
		expect(decisions).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ request: uriOf(STRANGER), epk: kit.epk.uri, outcome: 'declined', decidedBy: CODJ }),
				expect.objectContaining({ request: uriOf(PROMOTER), epk: kit.epk.uri, outcome: 'approved', decidedBy: DJ }),
				// The press kit's rules approved it, so the root did.
				expect.objectContaining({ request: uriOf(NO_SPACES), epk: open.epk.uri, outcome: 'approved', decidedBy: ROOT })
			])
		);
	});

	it("writes the request for someone whose PDS can't, on their behalf", async () => {
		const kit = f.kit(await f.publish(DJ));

		await f.t.epks.request(await f.t.viewer(NO_SPACES), kit, {});

		const written = f.t.net
			.spaceRecordsIn(requestSpace(), ROOT)
			.find((record) => record.uri.includes(COLLECTION.epkRequest));

		expect(written?.value).toMatchObject({ epk: kit.epk.uri, onBehalfOf: NO_SPACES });
		expect((await f.t.epks.requests(kit.epk))[0].requester.did).toBe(NO_SPACES);
	});

	it("lets anyone who manages it delete a press kit with its space, and everyone's access with it", async () => {
		const epk = await f.publish(DJ, { access: preset('open') });
		const other = await f.publish(DJ, { title: 'Festivals' });
		const kit = f.kit(epk);
		await f.t.epks.request(await f.t.viewer(STRANGER), kit, {});
		await f.t.epks.request(await f.t.viewer(NO_SPACES), kit, {});
		await f.t.epks.request(await f.t.viewer(NO_SPACES), f.kit(other), {});

		await expect(f.t.epks.remove(await f.t.viewer(STRANGER), kit)).rejects.toBeInstanceOf(ForbiddenError);
		await f.t.epks.remove(await f.t.viewer(CODJ), kit);

		expect(f.t.net.spaces.has(epk.space)).toBe(false);
		expect(f.t.net.records.has(`${ROOT}|${COLLECTION.epk}|${epk.rkey}`)).toBe(false);
		expect((await f.t.epks.forTeam(f.team)).map((kept) => kept.uri)).toEqual([other.uri]);
		expect(await f.t.epks.grants(epk)).toEqual([]);
		// The requests the root wrote for it and its grants go too; the asker's own request is theirs to delete, and the
		// other press kit's stays.
		expect(f.t.net.spaceRecordsIn(requestSpace(), ROOT).map((record) => record.value.epk)).toEqual([other.uri]);
		expect(f.t.net.spaceRecordsIn(requestSpace(), STRANGER)).toHaveLength(1);
		expect((await f.t.epks.requests(other)).map((request) => request.requester.did)).toEqual([NO_SPACES]);
	});

	it('fails a change or an access decision while HappyView is down, rather than taking a press kit for missing', async () => {
		const epk = await f.publish(DJ);
		const dj = await f.t.viewer(DJ);
		const draft = await f.t.epks.drafts.save(dj, f.team, { values: values({ title: 'Festivals' }) });
		const unanswered = async () => new Response('down', { status: 503 });

		const down = new EpkService(
			f.t.core,
			f.t.teams,
			new IndexedRepo(new HappyViewClient({ url: 'http://happyview.test', fetch: unanswered }), silentLogger, 0),
			async (id) => id
		);

		await expect(down.get(f.team, epk.rkey)).rejects.toBeInstanceOf(HappyViewError);
		await expect(down.byKey(epk.rkey)).rejects.toBeInstanceOf(HappyViewError);
		await expect(
			down.drafts.save(dj, f.team, { rkey: epk.rkey, cid: epk.cid, values: values({ title: 'Edited' }) })
		).rejects.toBeInstanceOf(HappyViewError);
		await expect(down.drafts.publish(dj, f.team, draft!.rkey)).rejects.toBeInstanceOf(HappyViewError);
		expect(f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${epk.rkey}`)?.value.title).toBe('Clubs');
		// Pages that list press kits still render without it.
		expect(await down.forTeam(f.team)).toEqual([]);
	});

	it('has the bootstrap watch the press kit, request spaces and backstages the root made', async () => {
		const epk = await f.publish(DJ);
		await f.t.epks.request(await f.t.viewer(STRANGER), f.kit(epk), {});

		expect(await ensureRootSpaces(f.t.core)).toEqual(
			expect.arrayContaining([epk.space, requestSpace(), f.team.draftSpace])
		);
	});

	it("indexes requests synced from the performer's request space, by the rules of the press kit they name", async () => {
		const kit = f.kit(await f.publish(DJ));
		const createdAt = new Date().toISOString();

		const asked = (
			space: string,
			repoDid: string,
			epk: string,
			rkey: string,
			value: Record<string, string> = { epk, createdAt }
		) =>
			f.t.epks.indexRequest({
				space,
				uri: `${space}/${repoDid}/${COLLECTION.epkRequest}/${rkey}`,
				repoDid,
				value: { ...value }
			});

		await asked(requestSpace(), STRANGER, kit.epk.uri, '3req');
		// A manager's own request, and one the root wrote naming nobody, aren't anyone's.
		await asked(requestSpace(), CODJ, kit.epk.uri, '3codj');
		await asked(requestSpace(), ROOT, kit.epk.uri, '3root');
		// Nor is one that isn't a request at all.
		await asked(requestSpace(), FRIEND, kit.epk.uri, '3bad', { epk: kit.epk.uri });
		expect((await f.t.epks.requests(kit.epk)).map((request) => request.requester.did)).toEqual([STRANGER]);

		await f.t.epks.unindexRequest(`${requestSpace()}/${STRANGER}/${COLLECTION.epkRequest}/3req`);
		expect(await f.t.epks.requests(kit.epk)).toEqual([]);

		// A request counts only in the request space of the performer whose press kit it names, under the root.
		const elsewhere = await otherDj();
		await asked(epkRequestSpace(ROOT, elsewhere), FRIEND, kit.epk.uri, '3other');
		await asked(epkRequestSpace(STRANGER, f.team.key!), FRIEND, kit.epk.uri, '3notroot');
		await asked(kit.epk.space, FRIEND, kit.epk.uri, '3kitspace');
		await asked(requestSpace(), FRIEND, f.team.uri, '3notkit');
		expect(await f.t.epks.requests(kit.epk)).toEqual([]);

		await asked(requestSpace(), FRIEND, kit.epk.uri, '3mine');
		expect(await f.t.epks.requests(kit.epk)).toMatchObject([
			{ uri: `${requestSpace()}/${FRIEND}/${COLLECTION.epkRequest}/3mine`, requester: { did: FRIEND } }
		]);

		await f.t.epks.writeGrant(f.team, kit.epk, { subject: STRANGER, via: 'approved', createdAt });
		expect((await f.t.epks.accessState(kit, await f.t.viewer(STRANGER))).kind).toBe('granted');

		// A request synced from the request space by someone already let in is answered already.
		await asked(requestSpace(), STRANGER, kit.epk.uri, '3again');

		const again = await f.t.db
			.selectFrom('epkRequest')
			.select('status')
			.where('uri', '=', `${requestSpace()}/${STRANGER}/${COLLECTION.epkRequest}/3again`)
			.executeTakeFirst();

		expect(again?.status).toBe('approved');
	});

	it("indexes grants only from the root, in the request space of the press kit's performer", async () => {
		const kit = f.kit(await f.publish(DJ));
		const grant = { subject: STRANGER, epk: kit.epk.uri, via: 'approved', createdAt: new Date().toISOString() };

		const uri = (space: string, repo: string) =>
			`${space}/${repo}/${COLLECTION.epkGrant}/${grantKey(kit.epk.rkey, STRANGER)}`;

		const synced = (space: string, repoDid: string, value: Record<string, string>) =>
			f.t.epks.indexGrant({ space, uri: uri(space, repoDid), repoDid, value });

		const elsewhere = await otherDj();

		// Anyone can write into the request space, but only the root grants; a grant names a press kit of the space's
		// performer the root holds, and only the request space holds grants.
		await synced(requestSpace(), STRANGER, grant);
		await synced(requestSpace(), ROOT, { subject: STRANGER, via: 'approved', createdAt: grant.createdAt });
		await synced(epkRequestSpace(ROOT, elsewhere), ROOT, grant);
		await synced(kit.epk.space, ROOT, grant);
		await synced(backstageSpace(ROOT, f.team.key!), ROOT, grant);
		expect(await f.t.db.selectFrom('epkGrant').selectAll().execute()).toEqual([]);

		await synced(requestSpace(), ROOT, grant);
		expect(await f.t.db.selectFrom('epkGrant').select(['spaceUri', 'subjectDid', 'uri']).execute()).toEqual([
			{ spaceUri: kit.epk.space, subjectDid: STRANGER, uri: uri(requestSpace(), ROOT) }
		]);
		expect(await f.t.epks.accessState(kit, await f.t.viewer(STRANGER))).toMatchObject({ kind: 'granted' });

		await f.t.epks.unindexGrant(uri(requestSpace(), ROOT));
		expect(await f.t.epks.accessState(kit, await f.t.viewer(STRANGER))).toMatchObject({ kind: 'canAsk' });
	});

	it('keys a grant by press kit and subject, a record key even for a did:web with a port', async () => {
		const epk = await f.publish(DJ);
		const web = 'did:web:localhost%3A2583';
		const grant = { subject: web, via: 'invited', createdAt: new Date().toISOString() } as const;

		expect(grantKey(epk.rkey, DJ)).toBe(`${epk.rkey}:${DJ}`);
		expect(grantKey(epk.rkey, web)).toBe(`${epk.rkey}:did:web:localhost~3A2583`);
		expect([isValidRecordKey(web), isValidRecordKey(grantKey(epk.rkey, web))]).toEqual([false, true]);
		// No DID has a "~", so no other subject's key is the same.
		expect(isValidDid('did:web:localhost~3A2583')).toBe(false);

		await f.t.epks.writeGrant(f.team, epk, grant);
		await f.t.epks.writeGrant(f.team, epk, grant);
		expect(grantOf(epk, web)).toMatchObject({ subject: web, epk: epk.uri });
		expect(f.t.net.spaceRecordsIn(requestSpace(), ROOT)).toHaveLength(1);
	});
});

describe('EpkService, before a DJ has a space', () => {
	it('keeps their press kit public and closed to requests until their first draft starts one', async () => {
		const f = await pressKitServices();
		const team = await f.t.teams.forDj(STRANGER);

		expect([team.key, team.draftSpace, team.managers]).toEqual([null, null, [STRANGER]]);
		expect(await f.t.epks.dashboard(team)).toEqual({ kits: [], drafts: [] });
		await expect(f.t.epks.ensureRequestSpace(team)).rejects.toThrow(/isn't taking requests/);

		// Their first draft needs the performer section of their profile, which starts their space.
		await expect(f.t.epks.drafts.save(await f.t.viewer(STRANGER), team, { values: values() })).rejects.toThrow(
			/performer section/
		);
		await listedDj(f.t, ADMIN, STRANGER, { name: 'Elsewhere' });
		const draft = await f.t.epks.drafts.save(await f.t.viewer(STRANGER), team, { values: values() });
		const started = await f.t.teams.forDj(STRANGER);

		expect(started.key).not.toBeNull();
		expect(draft?.uri.startsWith(started.draftSpace!)).toBe(true);
		await f.t.db.destroy();
	});

	it('tells someone signed in that a press kit of theirs takes no requests', async () => {
		const f = await pressKitServices();
		const clubs = await f.publish(DJ);
		const team = await f.t.teams.forDj(STRANGER);
		const { value } = f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${clubs.rkey}`)!;
		await f.t.net.client(ROOT).putRecord({
			collection: COLLECTION.epk,
			rkey: TID.nextStr(),
			record: { ...value, performer: team.uri, access: preset('open') }
		});
		f.t.epks.forget();
		const [epk] = await f.t.epks.forTeam(team);

		expect(await f.t.epks.accessState({ epk, owner: team }, await f.t.viewer(PROMOTER))).toEqual({ kind: 'closed' });
		await f.t.audit.idle();
		await f.t.db.destroy();
	});
});

describe('EpkService reads', () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;

	beforeEach(async () => {
		f = await pressKitServices();

		for (const sender of [PROMOTER, FRIEND]) await f.t.turnOn(sender, 'promoter');
	});
	afterEach(async () => {
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	/** The same services without a way to download blobs. */
	const blind = () =>
		new EpkService(
			{ ...f.t.core, fetchBlob: undefined, fetchSpaceBlob: undefined },
			f.t.teams,
			f.t.indexedRepo,
			async (id) => id
		);

	it('serves public photos to anyone and private ones only with the private part', async () => {
		const wide = await f.photo(DJ, 'wide');
		const secret = await f.photo(DJ, 'secret');
		const epk = await f.publish(DJ, { photos: [wide], content: { ...values().content, photos: [secret] } });
		const cid = (photo: typeof wide) => photo.image.ref.$link;
		const text = (found: { bytes: Uint8Array } | null) => found && new TextDecoder().decode(found.bytes);

		const shown = await f.t.epks.photo(epk, cid(wide), false);
		expect([text(shown), shown?.isPublic]).toEqual(['wide', true]);
		expect(await f.t.epks.photo(epk, cid(secret), false)).toBeNull();

		const hidden = await f.t.epks.photo(epk, cid(secret), true);
		expect([text(hidden), hidden?.isPublic]).toEqual(['secret', false]);
		expect(await f.t.epks.photo(epk, 'bafkreinotthere', true)).toBeNull();

		// Without a blob reader there's nothing to serve, and nothing to copy a photo with.
		expect(await blind().photo(epk, cid(wide), false)).toBeNull();
		expect(await blind().photo(epk, cid(secret), true)).toBeNull();
		await expect(blind().copyPhoto(f.t.net.client(ROOT), wide, { did: DJ })).rejects.toThrow(/no way to download/);
	});

	it("reads no private part when its space holds none, or one that doesn't validate", async () => {
		const epk = await f.publish(DJ);
		const root = f.t.net.client(ROOT);
		const at = { space: epk.space, collection: COLLECTION.epkContent, rkey: EPK_CONTENT_KEY };

		await root.putSpaceRecord({ ...at, record: { bio: 'No updatedAt' } });
		expect(await f.t.epks.content(epk)).toBeNull();

		await root.deleteSpaceRecord(at);
		expect(await f.t.epks.content(epk)).toBeNull();
	});

	it("skips a record in the root's repo that doesn't validate, and orders one never updated by when it was made", async () => {
		const clubs = await f.publish(DJ);
		const root = f.t.net.client(ROOT);
		const { updatedAt: _updatedAt, ...record } = f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${clubs.rkey}`)!.value;

		await root.putRecord({
			collection: COLLECTION.epk,
			rkey: TID.nextStr(),
			record: { ...record, title: 'Oldest', createdAt: '2020-01-01T00:00:00.000Z' }
		});
		await root.putRecord({ collection: COLLECTION.epk, rkey: TID.nextStr(), record: { ...record, title: '' } });
		await f.publish(CODJ, { title: 'Festivals' });
		f.t.epks.forget();

		expect((await f.t.epks.forTeam(f.team)).map((epk) => epk.record.title)).toEqual(['Festivals', 'Clubs', 'Oldest']);
	});

	it('leaves a press kit whose performer is gone out of the people whose follows it reads', async () => {
		const clubs = await f.publish(DJ, { access: preset('known') });
		const { value } = f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${clubs.rkey}`)!;
		await f.t.net.client(ROOT).putRecord({
			collection: COLLECTION.epk,
			rkey: TID.nextStr(),
			record: { ...value, performer: `at://${ROOT}/${COLLECTION.listing}/3gone` }
		});
		f.t.epks.forget();

		expect(await f.t.epks.followReaders()).toEqual([DJ]);
	});

	it('deletes a press kit whose space is gone already, and revokes someone who had no grant', async () => {
		const epk = await f.publish(DJ);
		const kit = f.kit(epk);
		await f.t.epks.invite(await f.t.viewer(DJ), kit, FRIEND);

		await f.t.epks.revoke(await f.t.viewer(DJ), kit, STRANGER);
		expect((await f.t.epks.grants(epk)).map((grant) => grant.subject.did)).toEqual([FRIEND]);

		await f.t.net.client(ROOT).deleteSpace(epk.space);
		await f.t.epks.remove(await f.t.viewer(CODJ), kit);
		expect(f.t.net.records.has(`${ROOT}|${COLLECTION.epk}|${epk.rkey}`)).toBe(false);
		expect(await f.t.epks.forTeam(f.team)).toEqual([]);
	});

	it("doesn't index a request in a press kit space under another account", async () => {
		const epk = await f.publish(DJ);
		const elsewhere = epkSpace(STRANGER, epk.rkey);

		await f.t.epks.indexRequest({
			space: elsewhere,
			uri: `${elsewhere}/${FRIEND}/${COLLECTION.epkRequest}/3req`,
			repoDid: FRIEND,
			value: { epk: epk.uri, createdAt: new Date().toISOString() }
		});
		expect(await f.t.epks.requests(epk)).toEqual([]);
	});
});
