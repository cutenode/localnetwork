import type { JsonObject } from '@atproto/lex-json';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { Viewer } from '#lib/types.ts';
import { validateRecord } from '../atproto/lexicons';
import { ForbiddenError, NotFoundError, UserError } from '../core';
import { attributionsIn } from '../testing/attributions';
import { createTestServices, ROOT } from '../testing/core';
import { RateLimiter } from '../rate-limit';
import { linkKey, parseLinks, UnclaimedDjs, unclaimedDjOptions, unclaimedDjUri } from './unclaimed-djs';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const HOST = 'did:plc:host';

const DOOR = 'did:plc:door';

const ADA = 'did:plc:ada';

const SOUNDCLOUD = 'https://soundcloud.com/ada';

describe('UnclaimedDjs', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let host: Viewer;
	let mod: Viewer;
	let party: string;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, HOST, ADA] });
		const admin = await t.viewer(ADMIN);
		await t.staff.grant(admin, MOD, 'moderator');
		mod = await t.viewer(MOD);
		host = await t.viewer(HOST);
		party = await t.parties.start(host, { basics: { name: 'Night Shift' }, avatar: 'keep', publish: true });
		await t.sharedSpaces.addPerson(admin, party, { did: DOOR, role: 'door' });
	});

	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const add = (name: string, links: string[] = [], actor = host) => t.unclaimedDjs.add(actor, party, { name, links });

	/** The attributions in the party's space, leaving out its start and people, which are its writes too. */
	const djLog = async () =>
		(await attributionsIn(t.core, party)).filter(({ entry }) => !entry.record.startsWith(party));

	/** The root's record of the DJ at `rkey`, as its repo has it. */
	const stored = async (rkey: string) => t.net.records.get(`${ROOT}|${COLLECTION.performerUnclaimed}|${rkey}`)?.value;

	/** Every unclaimed DJ the root wrote. */
	const written = () =>
		[...t.net.records.keys()].filter((at) => at.startsWith(`${ROOT}|${COLLECTION.performerUnclaimed}|`));

	describe('adding', () => {
		it("writes the DJ to the root's repo, with each link's kind read from its host", async () => {
			// Act
			const { dj, reused } = await add('  DJ   Ada ', [SOUNDCLOUD, 'instagram.com/ada.wav', 'ada.example']);

			// Assert
			expect(reused).toBe(false);
			expect(dj).toMatchObject({
				uri: `at://${ROOT}/${COLLECTION.performerUnclaimed}/${dj.rkey}`,
				name: 'DJ Ada',
				claimedBy: null,
				links: [
					{ kind: 'soundcloud', url: SOUNDCLOUD },
					{ kind: 'instagram', url: 'https://instagram.com/ada.wav' },
					{ kind: 'website', url: 'https://ada.example/' }
				]
			});
			const record = await stored(dj.rkey);
			expect(record).toMatchObject({ name: 'DJ Ada', links: dj.links });
			expect(() => validateRecord(COLLECTION.performerUnclaimed, record!)).not.toThrow();
			expect(await t.unclaimedDjs.byUri(dj.uri)).toEqual(dj);
		});

		it("records who added them in the party's log, and in the audit log", async () => {
			// Act
			const { dj } = await add('DJ Ada');

			// Assert
			expect(await djLog()).toEqual([
				expect.objectContaining({
					identity: party,
					entry: { record: dj.uri, cid: dj.cid, action: 'create', via: 'root', author: HOST }
				})
			]);
			await t.audit.idle();

			const entry = await t.db
				.selectFrom('auditEntry')
				.select(['summary', 'subject'])
				.where('action', '=', 'performer.add')
				.executeTakeFirst();

			expect(entry).toEqual({ summary: 'Added DJ Ada, a DJ not on Local Network', subject: party });
		});

		it('attributes a staff add to staff, and a hidden host as hidden', async () => {
			// Arrange
			await t.sharedSpaces.setHidden(host, party, HOST, true);

			// Act
			const byStaff = (await add('DJ Staff', [], mod)).dj;
			const byHidden = (await add('DJ Hidden')).dj;

			// Assert
			expect((await djLog()).map(({ entry }) => entry)).toEqual([
				{ record: byStaff.uri, cid: byStaff.cid, action: 'create', via: 'root', author: MOD, staff: true },
				{ record: byHidden.uri, cid: byHidden.cid, action: 'create', via: 'root', author: HOST, hidden: true }
			]);
		});

		it('refuses someone without events.manage, and a space that is not a party', async () => {
			// Arrange
			await t.turnOn(HOST, 'performer');
			const act = await t.sharedSpaces.createAct(host, { form: 'duo', basics: { name: 'Crew' } });

			// Act and assert
			await expect(add('DJ Ada', [], await t.viewer(DOOR))).rejects.toBeInstanceOf(ForbiddenError);
			await expect(add('DJ Ada', [], await t.viewer(ADA))).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.unclaimedDjs.add(host, act, { name: 'DJ Ada', links: [] })).rejects.toBeInstanceOf(NotFoundError);
			expect(await t.unclaimedDjs.search('DJ Ada')).toEqual([]);
		});

		it('refuses a DJ with no name, a name past 64 characters, a link that is not a web link, or too many links', async () => {
			await expect(add('  ')).rejects.toThrow(new UserError("Enter the DJ's name"));
			await expect(add('a'.repeat(65))).rejects.toThrow(new UserError('The name can be at most 64 characters'));
			await expect(add('DJ Ada', ['mailto:ada@example.com'])).rejects.toThrow(
				new UserError('"mailto:ada@example.com" isn\'t a web link')
			);
			await expect(add('DJ Ada', ['http://[nope'])).rejects.toBeInstanceOf(UserError);
			await expect(
				add(
					'DJ Ada',
					Array.from({ length: 13 }, (_, i) => `https://ada.example/${i}`)
				)
			).rejects.toThrow(new UserError('Add up to 12 links'));
		});

		it('gives back the DJ a link already names, however the link is written, and writes nothing', async () => {
			// Arrange
			const first = (await add('DJ Ada', [SOUNDCLOUD])).dj;

			// Act
			const again = await add('Ada', ['', 'http://www.SoundCloud.com/Ada/?ref=lineup#top']);

			// Assert
			expect(again).toEqual({ dj: first, reused: true });
			expect(written()).toHaveLength(1);
			expect(await djLog()).toHaveLength(1);
		});

		it('gives back a claimed DJ a link already names, and writes nothing', async () => {
			// Arrange
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);
			await t.unclaimedDjs.markClaimed(dj.rkey, ADA);

			// Act
			const again = await add('Ada', ['soundcloud.com/ada']);

			// Assert
			expect(again).toEqual({ dj: expect.objectContaining({ uri: dj.uri, claimedBy: ADA }), reused: true });
			expect(written()).toHaveLength(1);
		});
	});

	describe('searching', () => {
		it('finds unclaimed DJs by any of their links, then by name, shortest name first', async () => {
			// Arrange
			const long = (await add('Ada Lovelace Sound System')).dj;
			const ada = (await add('DJ Ada')).dj;
			const linked = (await add('Someone Else', ['instagram.com/ada.wav'])).dj;
			await add('Bo');

			// Act
			const byName = await t.unclaimedDjs.search('ada');
			const byLink = await t.unclaimedDjs.search('ada', ['https://www.instagram.com/ADA.wav', 'not a link']);

			// Assert
			expect(byName.map(({ uri }) => uri)).toEqual([ada.uri, long.uri]);
			expect(byLink.map(({ uri }) => uri)).toEqual([linked.uri, ada.uri, long.uri]);
		});

		it('takes the query literally, asks nothing under two characters, and finds claimed DJs by link only', async () => {
			// Arrange
			const { dj } = await add('100% Ada', [SOUNDCLOUD]);
			await add('DJ Ada');
			await t.unclaimedDjs.markClaimed(dj.rkey, ADA);

			// Act and assert
			expect(await t.unclaimedDjs.search('a')).toEqual([]);
			expect(await t.unclaimedDjs.search('0%')).toEqual([]);
			expect(await t.unclaimedDjs.search('100% Ada')).toEqual([]);
			expect(await t.unclaimedDjs.search('', [SOUNDCLOUD])).toEqual([
				expect.objectContaining({ uri: dj.uri, claimedBy: ADA })
			]);
		});
	});

	describe('claiming', () => {
		const claim = async (uri: string, did = ADA) =>
			t.requests.submit({
				actor: await t.viewer(did),
				kind: 'claim',
				performer: uri,
				claim: { relationship: 'self', evidence: 'My SoundCloud bio says localnetwork @ada.test' }
			});

		it('files a claim on the DJ for staff, naming the DJ', async () => {
			// Arrange
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);

			// Act
			const request = await claim(dj.uri);

			// Assert
			expect(request).toMatchObject({
				kind: 'claim',
				status: 'pending',
				venue: null,
				performer: { name: 'DJ Ada', path: `/dj/${dj.rkey}/dj-ada`, links: dj.links, claimedBy: null },
				record: { kind: 'claim', performer: dj.uri }
			});
			expect(() => validateRecord(COLLECTION.request, { ...request.record })).not.toThrow();
			await t.audit.idle();

			const entry = await t.db
				.selectFrom('auditEntry')
				.select('summary')
				.where('action', '=', 'request.submit')
				.executeTakeFirst();

			expect(entry?.summary).toBe('Submitted a claim for DJ Ada');
		});

		it('refuses a second open claim, a DJ that is not there, and one already claimed', async () => {
			// Arrange
			const { dj } = await add('DJ Ada');
			await claim(dj.uri);

			// Act and assert
			await expect(claim(dj.uri)).rejects.toThrow(
				new UserError('You already have a claim waiting for review on this DJ')
			);
			await expect(claim(`at://${ROOT}/${COLLECTION.performerUnclaimed}/3kgone2222222`)).rejects.toBeInstanceOf(
				NotFoundError
			);
			await t.unclaimedDjs.markClaimed(dj.rkey, HOST);
			await expect(claim(dj.uri, DOOR)).rejects.toThrow(new UserError('Someone already claimed this DJ'));
		});

		it('gives the DJ to the claimant when staff approve, and has HappyView read the claim', async () => {
			// Arrange
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);
			const request = await claim(dj.uri);

			// Act
			const decided = await t.requests.decide({ actor: mod, uri: request.uri, outcome: 'approved' });

			// Assert
			expect(decided).toMatchObject({ status: 'approved', performer: { claimedBy: ADA } });
			expect(await stored(dj.rkey)).toMatchObject({ claimedBy: ADA, claimedAt: expect.any(String) });
			expect((await t.indexedRepo.getRecord(ROOT, COLLECTION.performerUnclaimed, dj.rkey))?.value).toMatchObject({
				claimedBy: ADA
			});
			expect(await t.unclaimedDjs.credited({ kind: 'unclaimed', rkey: dj.rkey })).toEqual({ kind: 'dj', did: ADA });
			expect(await t.unclaimedDjs.search('ada')).toEqual([]);
		});

		it('leaves the DJ unclaimed when staff decline, and refuses to approve a claim on a DJ someone else got first', async () => {
			// Arrange
			const { dj } = await add('DJ Ada');
			const declined = await claim(dj.uri);
			const late = await claim(dj.uri, DOOR);

			// Act
			await t.requests.decide({ actor: mod, uri: declined.uri, outcome: 'rejected', reason: 'No proof' });
			const afterDecline = await t.unclaimedDjs.byRkey(dj.rkey);
			await t.unclaimedDjs.markClaimed(dj.rkey, HOST);

			// Assert
			expect(afterDecline?.claimedBy).toBeNull();
			await expect(t.requests.decide({ actor: mod, uri: late.uri, outcome: 'approved' })).rejects.toThrow(
				new UserError('Someone already claimed this DJ')
			);
			expect((await t.unclaimedDjs.byRkey(dj.rkey))?.claimedBy).toBe(HOST);
		});

		it('credits anyone else as they are, and an unclaimed DJ as themself until claimed', async () => {
			expect(await t.unclaimedDjs.credited({ kind: 'act', skey: '3kact' })).toEqual({ kind: 'act', skey: '3kact' });
			expect(await t.unclaimedDjs.credited({ kind: 'unclaimed', rkey: '3kgone' })).toEqual({
				kind: 'unclaimed',
				rkey: '3kgone'
			});
		});

		it('refuses a claim over a version the index lacks, keeping who claimed it there', async () => {
			// Arrange
			const { dj } = await add('DJ Ada');

			const write = async (rkey: string, change: JsonObject) =>
				(await t.core.root()).putRecord({
					collection: COLLECTION.performerUnclaimed,
					rkey,
					record: { ...(await stored(rkey)), ...change }
				});

			// Act and assert: claimed where the site didn't see it.
			await write(dj.rkey, { claimedBy: DOOR });
			await expect(t.unclaimedDjs.markClaimed(dj.rkey, ADA)).rejects.toThrow(
				new UserError('Someone already claimed this DJ')
			);
			expect(await stored(dj.rkey)).toMatchObject({ claimedBy: DOOR });

			// And only renamed there, which the next try builds on.
			const other = (await add('DJ Bo')).dj;
			await write(other.rkey, { name: 'DJ Boe' });
			await expect(t.unclaimedDjs.markClaimed(other.rkey, ADA)).rejects.toThrow(
				new UserError('This DJ changed just now. Try again.', 409)
			);
			await t.unclaimedDjs.markClaimed(other.rkey, ADA);
			expect(await stored(other.rkey)).toMatchObject({ name: 'DJ Boe', claimedBy: ADA });
		});

		it('refuses to approve a claim on a DJ whose record is gone', async () => {
			// Arrange
			const { dj } = await add('DJ Ada');
			const request = await claim(dj.uri);
			await (await t.core.root()).deleteRecord({ collection: COLLECTION.performerUnclaimed, rkey: dj.rkey });

			// Act and assert
			await expect(t.unclaimedDjs.markClaimed(dj.rkey, ADA)).rejects.toThrow(new NotFoundError('That DJ is gone'));
			await t.unclaimedDjs.reconcile();
			await expect(t.requests.decide({ actor: mod, uri: request.uri, outcome: 'approved' })).rejects.toThrow(
				new UserError('That DJ is gone')
			);
		});
	});

	describe('proving with Keytrace', () => {
		it('gives the DJ to someone who proved one of its links with Keytrace, with no review', async () => {
			// Arrange
			const { dj } = await add('DJ Ada', ['https://instagram.com/ada.wav', SOUNDCLOUD]);
			t.keytrace.set(ADA, ['https://github.com/ada', 'https://instagram.com/ada.wav']);

			// Act
			const result = await t.unclaimedDjs.proveWithKeytrace(await t.viewer(ADA), dj.rkey);

			// Assert
			expect(result).toMatchObject({ link: 'https://instagram.com/ada.wav', dj: { claimedBy: ADA } });
			expect(await stored(dj.rkey)).toMatchObject({ claimedBy: ADA });
			await t.audit.idle();

			const entry = await t.db
				.selectFrom('auditEntry')
				.select(['summary', 'actorDid'])
				.where('action', '=', 'performer.claim')
				.executeTakeFirst();

			expect(entry).toEqual({
				summary: 'Claimed DJ Ada with a Keytrace proof of https://instagram.com/ada.wav',
				actorDid: ADA
			});
		});

		it('refuses proofs of other links, and a DJ already claimed or gone', async () => {
			// Arrange
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);
			t.keytrace.set(ADA, ['https://soundcloud.com/bo']);
			const ada = await t.viewer(ADA);

			// Act and assert
			await expect(t.unclaimedDjs.proveWithKeytrace(ada, dj.rkey)).rejects.toThrow(
				new UserError("None of your Keytrace proofs are for this DJ's links")
			);
			await t.unclaimedDjs.markClaimed(dj.rkey, HOST);
			await expect(t.unclaimedDjs.proveWithKeytrace(ada, dj.rkey)).rejects.toThrow(
				new UserError('Someone already claimed this DJ')
			);
			await expect(t.unclaimedDjs.proveWithKeytrace(ada, '3kgone')).rejects.toBeInstanceOf(NotFoundError);
		});

		it("says so when Keytrace can't be reached, and claims nothing", async () => {
			// Arrange
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);
			t.keytrace.set(ADA, new Error('Keytrace is down'));

			// Act and assert
			await expect(t.unclaimedDjs.proveWithKeytrace(await t.viewer(ADA), dj.rkey)).rejects.toMatchObject({
				message: "Couldn't check your Keytrace proofs. Try again in a minute.",
				status: 503
			});
			expect((await t.unclaimedDjs.byRkey(dj.rkey))?.claimedBy).toBeNull();
			expect(await stored(dj.rkey)).not.toHaveProperty('claimedBy');
		});
	});

	describe('rate limits', () => {
		it('turns away adds and Keytrace checks past the limit for each account', async () => {
			// Arrange
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);
			const once = new RateLimiter(1, 0);
			const djs = new UnclaimedDjs(t.core, t.sharedSpaces, t.indexedRepo, async () => [], once);
			const ada = await t.viewer(ADA);

			// Act and assert
			await djs.add(host, party, { name: 'DJ Bo', links: [] });
			await expect(djs.add(host, party, { name: 'DJ Cy', links: [] })).rejects.toMatchObject({ status: 429 });
			await expect(djs.proveWithKeytrace(ada, dj.rkey)).rejects.not.toMatchObject({ status: 429 });
			await expect(djs.proveWithKeytrace(ada, dj.rkey)).rejects.toMatchObject({
				message: 'Too many requests. Try again in a minute.',
				status: 429
			});
		});
	});

	describe('lineup options', () => {
		it("names a claimed DJ by their DID while their handle isn't known", async () => {
			const { dj } = await add('DJ Ada', [SOUNDCLOUD]);
			const stranger = 'did:plc:stranger';

			expect(await unclaimedDjOptions(t.accounts, [{ ...dj, claimedBy: stranger }])).toEqual([
				{ uri: dj.uri, rkey: dj.rkey, name: 'DJ Ada', links: dj.links, path: `@${stranger}` }
			]);
		});
	});

	describe('reconciling', () => {
		it("indexes the root's valid records and drops rows whose record is gone", async () => {
			// Arrange
			const kept = (await add('DJ Ada', [SOUNDCLOUD])).dj;
			const gone = (await add('DJ Bo')).dj;
			const root = await t.core.root();
			await root.deleteRecord({ collection: COLLECTION.performerUnclaimed, rkey: gone.rkey });
			await root.putRecord({ collection: COLLECTION.performerUnclaimed, rkey: '3kbroken22222', record: { name: 7 } });
			await t.db.deleteFrom('unclaimedDj').where('uri', '=', kept.uri).execute();

			// Act
			await t.unclaimedDjs.reconcile();

			// Assert
			expect(await t.unclaimedDjs.byRkey(kept.rkey)).toEqual(kept);
			expect(await t.unclaimedDjs.byRkey(gone.rkey)).toBeNull();
			expect(await t.unclaimedDjs.byRkey('3kbroken22222')).toBeNull();
		});

		it("indexes a DJ whose link isn't a web link, finding them by name only", async () => {
			// Arrange
			const now = new Date().toISOString();

			const record = {
				name: 'DJ Ftp',
				links: [{ kind: 'website', url: 'ftp://files.example/ada' }],
				createdAt: now,
				updatedAt: now
			};

			await (
				await t.core.root()
			).putRecord({
				collection: COLLECTION.performerUnclaimed,
				rkey: '3kftp22222222',
				record: validateRecord(COLLECTION.performerUnclaimed, record)
			});

			// Act
			await t.unclaimedDjs.reconcile();

			// Assert
			expect(await t.unclaimedDjs.byRkey('3kftp22222222')).toMatchObject({ name: 'DJ Ftp' });
			expect(await t.unclaimedDjs.search('DJ Ftp')).toEqual([expect.objectContaining({ name: 'DJ Ftp' })]);
		});

		it('empties the index when the root has none', async () => {
			// Arrange
			const { dj } = await add('DJ Ada');
			await (await t.core.root()).deleteRecord({ collection: COLLECTION.performerUnclaimed, rkey: dj.rkey });

			// Act
			await t.unclaimedDjs.reconcile();

			// Assert
			expect(await t.unclaimedDjs.byRkey(dj.rkey)).toBeNull();
		});
	});
});

describe('links', () => {
	it('reads the same page from any way of writing it', () => {
		const keys = [
			'https://www.soundcloud.com/Ada/',
			'http://m.soundcloud.com/ada?x=1#y',
			'https://soundcloud.com/ada'
		].map((url) => linkKey(new URL(url)));

		expect(new Set(keys)).toEqual(new Set(['soundcloud.com/ada']));
	});

	it('keeps each link once, and reads every known host', () => {
		const links = parseLinks([
			'soundcloud.com/a',
			'https://soundcloud.com/a/',
			'mixcloud.com/a',
			'ada.bandcamp.com',
			'bsky.app/profile/a',
			'ra.co/dj/a',
			'residentadvisor.net/dj/a',
			'youtu.be/a',
			'open.spotify.com/artist/a',
			'twitch.tv/a'
		]);

		expect(links.map(({ kind }) => kind)).toEqual([
			'soundcloud',
			'mixcloud',
			'bandcamp',
			'bluesky',
			'residentAdvisor',
			'residentAdvisor',
			'youtube',
			'spotify',
			'twitch'
		]);
	});

	it("reads an unclaimed DJ's page path, or a whole link to it, as their URI", () => {
		const uri = `at://${ROOT}/${COLLECTION.performerUnclaimed}/3kada22222222`;

		expect(unclaimedDjUri(ROOT, '/dj/3kada22222222/dj-ada')).toBe(uri);
		expect(unclaimedDjUri(ROOT, 'https://localnetwork.computer/dj/3kada22222222')).toBe(uri);
		expect(unclaimedDjUri(ROOT, '@ada.test')).toBeNull();
		expect(unclaimedDjUri(ROOT, '/dj/short')).toBeNull();
	});
});
