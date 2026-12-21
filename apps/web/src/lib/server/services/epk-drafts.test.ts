import { XRPCError } from '@atproto/api';
import type { JsonObject } from '@atproto/lex-json';
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTION, EPK_CONTENT_KEY } from '#lib/nsid.ts';
import { z } from 'zod';
import { memberSpacePolicy, recordCid } from '../atproto/repo-client';
import { ForbiddenError, NotFoundError, UserError } from '../core';
import { HappyViewClient } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { ROOT } from '../testing/core';
import { EpkService } from './epk';
import { FakeRootClient } from '../testing/fakes';
import { listedDj } from '../testing/performers';
import { ADMIN, CODJ, DJ, NO_SPACES, pressKitServices, STRANGER, values } from '../testing/press-kits';

describe('EpkDrafts', () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;

	beforeEach(async () => {
		f = await pressKitServices();
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	const save = async (did: string, rkey: string | undefined, overrides: Parameters<typeof values>[0] = {}) =>
		f.t.epks.drafts.save(await f.t.viewer(did), f.team, {
			rkey,
			cid: await f.opened(rkey),
			values: values(overrides)
		});

	const publish = async (did: string, rkey: string, overwrite?: Parameters<typeof f.t.epks.drafts.publish>[3]) =>
		f.t.epks.drafts.publish(await f.t.viewer(did), f.team, rkey, overwrite);

	const published = (rkey: string) => f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${rkey}`)!;

	const content = (space: string) =>
		f.t.net.spaceRecords.get(`${space}|${ROOT}|${COLLECTION.epkContent}|${EPK_CONTENT_KEY}`)!.value;

	it("keeps each person's draft in their repo in the performer's backstage, holding only the fields it changes", async () => {
		const epk = await f.publish(DJ);
		const backstage = f.team.draftSpace!;

		const draft = await save(CODJ, epk.rkey, { title: 'Clubs 2027', content: { ...values().content, techRider: '' } });

		expect(draft).toMatchObject({
			rkey: epk.rkey,
			author: { did: CODJ },
			repo: CODJ,
			base: { uri: epk.uri, cid: epk.cid },
			fields: ['title', 'content.techRider'],
			status: 'current'
		});
		expect(f.t.net.spaceRecords.get(`${backstage}|${CODJ}|${COLLECTION.epkDraft}|${epk.rkey}`)?.value).toMatchObject({
			changes: { title: 'Clubs 2027', content: { techRider: '' } },
			previous: { title: 'Clubs', content: { techRider: '2x CDJ-3000' } }
		});
		expect(Object.fromEntries(f.t.net.spaces.get(backstage)!.members)).toEqual({
			[DJ]: { read: true, write: true },
			[CODJ]: { read: true, write: true }
		});
		expect(f.t.net.spaces.get(backstage)?.policy).toEqual(memberSpacePolicy());

		// Changing it back leaves nothing to publish, so the draft goes.
		expect(await save(CODJ, epk.rkey)).toBeNull();
		expect(f.t.net.spaceRecordsIn(backstage, CODJ)).toEqual([]);
		expect((await f.t.epks.dashboard(f.team)).kits[0].drafts).toEqual([]);
	});

	it("applies only a draft's changes onto the published press kit, so a co-manager's publish in between stays", async () => {
		const epk = await f.publish(DJ);

		await save(DJ, epk.rkey, { title: 'Clubs 2027' });
		await save(CODJ, epk.rkey, { content: { ...values().content, bio: 'A newer long bio' } });
		expect((await f.t.epks.dashboard(f.team)).kits[0].drafts.map((draft) => draft.status)).toEqual([
			'current',
			'current'
		]);

		expect((await publish(CODJ, epk.rkey)).kind).toBe('published');
		// DJ's draft started from the version before, so it reads as behind until it's published too.
		const [behind] = (await f.t.epks.dashboard(f.team)).kits[0].drafts;
		expect(behind).toMatchObject({ author: { did: DJ }, status: 'behind' });

		const result = await publish(DJ, epk.rkey);

		expect(result).toMatchObject({ kind: 'published', epk: { rkey: epk.rkey, record: { title: 'Clubs 2027' } } });
		expect(content(epk.space)).toMatchObject({ bio: 'A newer long bio', techRider: '2x CDJ-3000' });
		expect(published(epk.rkey).value).toMatchObject({ createdAt: epk.record.createdAt, headline: epk.record.headline });
		expect(f.t.net.spaceRecordsIn(f.team.draftSpace!)).toEqual([]);
		expect((await f.t.epks.dashboard(f.team)).kits[0].drafts).toEqual([]);
	});

	it('names the language of the words a draft changes, on just the records whose words it changes', async () => {
		const wordless = { headline: undefined, bio: undefined, content: { mixes: values().content?.mixes } };
		const epk = await f.publish(DJ, wordless);
		const backstage = f.team.draftSpace!;
		const draft = () => f.t.net.spaceRecordsIn(backstage, DJ)[0]?.value;
		expect(published(epk.rkey).value.langs).toBeUndefined();
		expect(content(epk.space).langs).toBeUndefined();

		await save(DJ, epk.rkey, { ...wordless, title: 'Clubs 2027' });
		expect(draft().langs).toBeUndefined();
		await publish(DJ, epk.rkey);
		expect(published(epk.rkey).value.langs).toBeUndefined();

		await save(DJ, epk.rkey, {
			...wordless,
			title: 'Clubs 2027',
			content: { ...wordless.content, bio: 'The long bio' }
		});
		expect(draft().langs).toEqual(['en']);
		await publish(DJ, epk.rkey);
		expect(content(epk.space).langs).toEqual(['en']);
		expect(published(epk.rkey).value.langs).toBeUndefined();
		// As if the long bio had been written in German.
		content(epk.space).langs = ['de'];

		await save(DJ, epk.rkey, {
			title: 'Clubs 2027',
			bio: 'Rolling techno, all night',
			content: { ...wordless.content, bio: 'The long bio' }
		});
		await publish(DJ, epk.rkey);
		expect(published(epk.rkey).value.langs).toEqual(['en']);
		expect(content(epk.space).langs).toEqual(['de']);
	});

	it('stops at a field someone else published since the draft changed it, and overwrites it only when told to', async () => {
		const epk = await f.publish(DJ);

		await save(DJ, epk.rkey, { headline: "DJ's headline", bio: 'Same new bio' });
		await save(CODJ, epk.rkey, { headline: "CODJ's headline", bio: 'Same new bio' });
		await publish(CODJ, epk.rkey);
		const after = published(epk.rkey).cid;

		const result = await publish(DJ, epk.rkey);

		// The bio both published the same way isn't a conflict.
		expect(result).toEqual({
			kind: 'conflict',
			conflicts: [
				{
					field: 'headline',
					published: "CODJ's headline",
					previous: 'Rolling techno for late rooms',
					draft: "DJ's headline"
				}
			]
		});
		expect(published(epk.rkey).cid).toBe(after);

		expect((await publish(DJ, epk.rkey, { overwrite: ['headline'] })).kind).toBe('published');
		expect(published(epk.rkey).value.headline).toBe("DJ's headline");
	});

	it('publishes the card colors a draft picks as a new version, stops at ones published since, and clears them', async () => {
		const epk = await f.publish(DJ);
		const colors = { background: '#1f3a5f', accent: '#f2a541' };

		// Left to the name, the record has none, so its card is drawn as before.
		expect(published(epk.rkey).value).not.toHaveProperty('cardColors');
		await save(DJ, epk.rkey, { cardColors: colors });
		await save(CODJ, epk.rkey, { cardColors: { background: '#202020', accent: '#40c0ff' } });
		await publish(CODJ, epk.rkey);

		expect(await publish(DJ, epk.rkey)).toMatchObject({
			kind: 'conflict',
			conflicts: [{ field: 'cardColors', published: { background: '#202020' }, previous: undefined, draft: colors }]
		});
		const result = await publish(DJ, epk.rkey, { overwrite: ['cardColors'] });

		assert(result.kind === 'published');
		expect(result.epk.record.cardColors).toEqual(colors);
		// A new record version, so the card at its address is drawn again.
		expect(result.epk.cid).not.toBe(epk.cid);

		expect((await save(DJ, epk.rkey))?.changes).toEqual({ cardColors: {} });
		await publish(DJ, epk.rkey);
		expect(published(epk.rkey).value).not.toHaveProperty('cardColors');
	});

	it('keeps the published value from when a field first changed, across saves of the same draft', async () => {
		const epk = await f.publish(DJ);

		await save(DJ, epk.rkey, { headline: 'First try' });
		await save(CODJ, epk.rkey, { headline: "CODJ's headline" });
		await publish(CODJ, epk.rkey);
		await save(DJ, epk.rkey, { headline: 'Second try' });

		expect((await publish(DJ, epk.rkey)).kind).toBe('conflict');
	});

	it("copies a draft's new photos into the root's repo on publish, and published ones a draft keeps into its writer's", async () => {
		const wide = await f.photo(DJ, 'wide');
		const secret = await f.photo(DJ, 'secret');
		const epk = await f.publish(DJ, { photos: [wide], content: { ...values().content, photos: [secret] } });
		const holders = (photo: typeof wide) => f.t.net.blobHolders.get(photo.image.ref.$link);

		expect(holders(wide)).toEqual(new Set([DJ, ROOT]));
		expect(holders(secret)).toEqual(new Set([DJ, ROOT]));

		// CODJ never uploaded these, so their PDS takes the draft only once they hold copies.
		const square = await f.photo(CODJ, 'square');
		await save(CODJ, epk.rkey, { photos: [square, wide], content: { ...values().content, photos: [secret] } });
		expect(holders(wide)).toEqual(new Set([DJ, ROOT, CODJ]));
		expect(holders(secret)).toEqual(new Set([DJ, ROOT]));
		// Clearing the private photos names them in what the draft replaces, so CODJ holds those too.
		await save(CODJ, epk.rkey, { photos: [square, wide], content: { ...values().content, photos: [] } });
		expect(holders(secret)).toEqual(new Set([DJ, ROOT, CODJ]));

		await publish(CODJ, epk.rkey);
		expect(holders(square)).toEqual(new Set([CODJ, ROOT]));
		expect(published(epk.rkey).value.photos).toMatchObject([{ alt: 'square' }, { alt: 'wide' }]);
		expect(content(epk.space).photos).toBeUndefined();
	});

	it("publishes even when the manager's session lapsed before their draft could be deleted", async () => {
		const epk = await f.publish(DJ);
		await save(DJ, epk.rkey, { title: 'Clubs 2027' });
		f.t.capable.delete(DJ);

		expect((await publish(DJ, epk.rkey)).kind).toBe('published');
		expect(published(epk.rkey).value.title).toBe('Clubs 2027');
		// The draft left behind holds nothing the published press kit doesn't.
		expect((await f.t.epks.dashboard(f.team)).kits[0].drafts.map((draft) => draft.status)).toEqual(['behind']);
	});

	it('makes a new press kit from a draft, under a key the root chooses', async () => {
		const draft = await save(CODJ, undefined, { title: 'Festivals' });

		expect(draft?.status).toBe('new');
		expect((await f.t.epks.dashboard(f.team)).drafts.map((entry) => entry.rkey)).toEqual([draft!.rkey]);
		expect(await save(CODJ, draft!.rkey, { title: 'Festivals 2027' })).toMatchObject({ rkey: draft!.rkey });

		const result = await publish(CODJ, draft!.rkey);

		if (result.kind !== 'published') throw new Error('a new press kit has nothing to conflict with');
		expect(result.epk).toMatchObject({ record: { title: 'Festivals 2027' } });
		expect(result.epk.rkey).not.toBe(draft!.rkey);
		expect(f.t.net.records.has(`${ROOT}|${COLLECTION.epk}|${draft!.rkey}`)).toBe(false);
		expect((await f.t.epks.dashboard(f.team)).drafts).toEqual([]);
	});

	it("finishes a new press kit's publish under the key it started with, and keeps a leftover draft with it", async () => {
		const draft = await save(DJ, undefined, { title: 'Festivals' });
		f.t.capable.delete(DJ);

		// The draft can't be deleted without DJ's session, so it stays, standing for the press kit it became.
		const result = await publish(DJ, draft!.rkey);

		if (result.kind !== 'published') throw new Error('a new press kit has nothing to conflict with');
		const { kits } = await f.t.epks.dashboard(f.team);

		expect(kits.map((kit) => [kit.epk.rkey, kit.drafts.map((entry) => entry.status)])).toEqual([
			[result.epk.rkey, ['behind']]
		]);
		expect(await publish(DJ, result.epk.rkey)).toMatchObject({ kind: 'published', epk: { rkey: result.epk.rkey } });
		expect(await f.t.epks.forTeam(f.team)).toHaveLength(1);
	});

	it("writes a draft on the behalf of someone whose PDS can't, under a key of its own", async () => {
		const epk = await f.publish(DJ);
		await f.addManager(NO_SPACES);
		const manager = await f.t.viewer(NO_SPACES);

		const photo = {
			image: await f.t.epks.drafts.uploadPhoto(manager, new Uint8Array([1, 2]), 'image/png'),
			alt: 'tiny'
		};

		const draft = await f.t.epks.drafts.save(manager, f.team, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: values({ photos: [photo] })
		});

		expect(draft).toMatchObject({ rkey: epk.rkey, author: { did: NO_SPACES }, repo: ROOT });
		const [written] = f.t.net.spaceRecordsIn(f.team.draftSpace!, ROOT);
		expect(written.uri).not.toContain(epk.rkey);
		expect(written.value).toMatchObject({ onBehalfOf: NO_SPACES, base: { uri: epk.uri } });

		expect((await f.t.epks.drafts.publish(manager, f.team, epk.rkey)).kind).toBe('published');
		expect(published(epk.rkey).value.photos).toMatchObject([{ alt: 'tiny' }]);
		expect(f.t.net.spaceRecordsIn(f.team.draftSpace!, ROOT)).toEqual([]);
	});

	/** CODJ saves a draft while only the root can write it for them, then can write their own again. */
	const heldByRoot = async (rkey: string | undefined, overrides: Parameters<typeof values>[0]) => {
		f.t.capable.delete(CODJ);
		const draft = await save(CODJ, rkey, overrides);
		f.t.capable.add(CODJ);

		return draft!;
	};

	it('drops the copy of a draft the root held once its author saves their own over it, so it never comes back', async () => {
		const epk = await f.publish(DJ);
		const space = f.team.draftSpace!;
		const drafts = async () => (await f.t.epks.dashboard(f.team)).kits[0].drafts.map((draft) => draft.repo);

		for (const finish of [
			async () => f.t.epks.drafts.discard(await f.t.viewer(CODJ), f.team, epk.rkey),
			async () => expect((await publish(CODJ, epk.rkey)).kind).toBe('published')
		]) {
			await heldByRoot(epk.rkey, { title: 'Held' });
			expect(await drafts()).toEqual([ROOT]);

			await save(CODJ, epk.rkey, { title: 'Clubs 2027' });
			expect(await drafts()).toEqual([CODJ]);
			expect(f.t.net.spaceRecordsIn(space, ROOT)).toEqual([]);

			await finish();
			expect(await drafts()).toEqual([]);
			expect(f.t.net.spaceRecordsIn(space)).toEqual([]);
		}
	});

	it("keeps a new press kit's photos and address when its author saves their own draft over the root's", async () => {
		await f.publish(DJ);
		f.t.capable.delete(CODJ);

		const photo = {
			image: await f.t.epks.drafts.uploadPhoto(await f.t.viewer(CODJ), new Uint8Array([3, 4]), 'image/png'),
			alt: 'held'
		};

		const { rkey } = await heldByRoot(undefined, { title: 'Festivals', photos: [photo] });
		const own = await save(CODJ, rkey, { title: 'Festivals 2027', photos: [photo] });

		expect(own).toMatchObject({ rkey, repo: CODJ });
		// CODJ's PDS takes the draft only once they hold the photo the root uploaded for them.
		expect(f.t.net.blobHolders.get(photo.image.ref.$link)).toEqual(new Set([ROOT, CODJ]));

		// Read again as it syncs, it's still the draft at that address.
		const [{ uri, cid, value }] = f.t.net.spaceRecordsIn(f.team.draftSpace!, CODJ);
		await f.t.epks.drafts.index({
			space: f.team.draftSpace!,
			uri,
			repoDid: CODJ,
			rkey: uri.split('/').at(-1)!,
			cid,
			value
		});
		expect(await save(CODJ, rkey, { title: 'Festivals 2028', photos: [photo] })).toMatchObject({ rkey, repo: CODJ });
	});

	it('still saves a draft when the copy the root held could not be deleted, and tries again with the next save', async () => {
		const epk = await f.publish(DJ);
		await heldByRoot(epk.rkey, { title: 'Held' });
		const held = () => f.t.net.spaceRecordsIn(f.team.draftSpace!, ROOT);

		vi.spyOn(FakeRootClient.prototype, 'deleteSpaceRecord').mockRejectedValueOnce(new Error('the PDS is down'));
		expect(await save(CODJ, epk.rkey, { title: 'Clubs 2027' })).toMatchObject({ repo: CODJ });
		expect(held()).toHaveLength(1);

		await save(CODJ, epk.rkey, { title: 'Clubs 2028' });
		expect(held()).toEqual([]);
	});

	it("says when a draft's press kit was deleted, and lets its manager discard it", async () => {
		const epk = await f.publish(DJ);
		await save(DJ, epk.rkey, { title: 'Clubs 2027' });
		await f.t.epks.remove(await f.t.viewer(CODJ), f.kit(epk));

		expect((await f.t.epks.dashboard(f.team)).drafts.map((draft) => draft.status)).toEqual(['deleted']);
		await expect(publish(DJ, epk.rkey)).rejects.toThrow(/was deleted/);

		await f.t.epks.drafts.discard(await f.t.viewer(DJ), f.team, epk.rkey);
		expect((await f.t.epks.dashboard(f.team)).drafts).toEqual([]);
		await expect(publish(DJ, epk.rkey)).rejects.toBeInstanceOf(NotFoundError);
	});

	it('only lets the people who manage its press kits draft, and only their drafts count', async () => {
		const epk = await f.publish(DJ);

		await expect(save(STRANGER, epk.rkey)).rejects.toBeInstanceOf(ForbiddenError);
		await expect(save(DJ, '3mynzwtu72z2t', { title: 'Nope' })).rejects.toThrow(/does not exist/);

		await save(CODJ, epk.rkey, { title: 'Clubs 2027' });
		await f.removePerson(CODJ);
		expect((await f.t.epks.dashboard(f.team)).kits.flatMap((kit) => kit.drafts)).toEqual([]);
	});

	it('asks for a name before publishing a new press kit, and for a retry when someone published at the same moment', async () => {
		const nameless = await save(DJ, undefined, { title: '', access: undefined });
		await expect(publish(DJ, nameless!.rkey)).rejects.toThrow(/Give the press kit a name/);

		const epk = await f.publish(DJ);
		await save(DJ, epk.rkey, { title: 'Clubs 2027' });
		vi.spyOn(FakeRootClient.prototype, 'putRecord').mockRejectedValueOnce(new XRPCError(400, 'InvalidSwap'));
		await expect(publish(DJ, epk.rkey)).rejects.toMatchObject({ status: 409 });
		expect((await publish(DJ, epk.rkey)).kind).toBe('published');
	});

	it('saves a draft only over the published version its form was opened on', async () => {
		const epk = await f.publish(DJ);
		const codj = await f.t.viewer(CODJ);
		const stale = new UserError('This press kit changed since you opened it. Reload and try again.', 409);

		// DJ publishes again while CODJ's form is still open on the first version.
		await f.publish(DJ, { headline: 'Warehouse techno' }, epk.rkey);
		await expect(
			f.t.epks.drafts.save(codj, f.team, { rkey: epk.rkey, cid: epk.cid, values: values({ title: 'Clubs 2027' }) })
		).rejects.toEqual(stale);
		await expect(f.t.epks.drafts.save(codj, f.team, { rkey: epk.rkey, values: values() })).rejects.toEqual(stale);
		expect(f.t.net.spaceRecordsIn(f.team.draftSpace!, CODJ)).toEqual([]);

		// Reloaded, it saves.
		expect(await save(CODJ, epk.rkey, { title: 'Clubs 2027', headline: 'Warehouse techno' })).toMatchObject({
			status: 'current',
			fields: ['title']
		});
	});

	it("has HappyView re-read the root's press kits when the PDS holds a version it doesn't serve yet", async () => {
		const backfilled: string[] = [];

		const admin = new HappyViewClient({
			url: 'http://happyview.test',
			apiKey: 'hv_test',
			fetch: async (url, init) => {
				const request = new Request(url, init);

				if (new URL(request.url).pathname !== '/admin/backfill') return f.t.happyView.fetch(request);
				const backfill = z.object({ collection: z.string(), dids: z.array(z.string()) });
				const { collection, dids } = backfill.parse(await request.json());
				backfilled.push(...dids.map((did) => `${collection} ${did}`));

				return Response.json({ id: 'job', status: 'running' });
			}
		});

		const epks = new EpkService(f.t.core, f.t.teams, new IndexedRepo(admin, silentLogger, 0), async (id) => id);

		const epk = await f.publish(DJ);
		const dj = await f.t.viewer(DJ);
		await epks.drafts.save(dj, f.team, { rkey: epk.rkey, cid: epk.cid, values: values({ title: 'Clubs 2027' }) });

		// Another app changes it in the root's repo, and HappyView hasn't heard yet.
		const key = `${ROOT}|${COLLECTION.epk}|${epk.rkey}`;
		const elsewhere = { ...published(epk.rkey).value, headline: 'Changed elsewhere' };
		f.t.net.records.set(key, { uri: epk.uri, cid: await recordCid(elsewhere), value: elsewhere });

		await expect(epks.drafts.publish(dj, f.team, epk.rkey)).rejects.toMatchObject({ status: 409 });
		expect(published(epk.rkey).value.headline).toBe('Changed elsewhere');
		expect(backfilled).toEqual([`${COLLECTION.epk} ${ROOT}`]);
	});

	it("won't publish a draft onto another performer's press kit, whatever key it names", async () => {
		await listedDj(f.t, ADMIN, STRANGER, { name: 'Elsewhere' });
		const other = await f.t.teams.forDj(STRANGER);

		const theirs = await f.t.epks.drafts.save(await f.t.viewer(STRANGER), other, { values: values() });
		const result = await f.t.epks.drafts.publish(await f.t.viewer(STRANGER), other, theirs!.rkey);

		if (result.kind !== 'published') throw new Error('a new press kit has nothing to conflict with');
		const target = result.epk;
		const space = f.team.draftSpace!;
		const now = new Date().toISOString();

		// CODJ writes drafts under the other performer's key straight into this one's backstage.
		const write = (rkey: string, value: JsonObject) =>
			f.t.epks.drafts.index({
				space,
				uri: `${space}/${CODJ}/${COLLECTION.epkDraft}/${rkey}`,
				repoDid: CODJ,
				rkey,
				cid: 'c',
				value
			});

		await write(target.rkey, {
			changes: { title: 'Taken over' },
			base: { uri: target.uri, cid: target.cid },
			createdAt: now,
			updatedAt: now
		});
		await expect(publish(CODJ, target.rkey)).rejects.toThrow(/does not exist/);

		// Without a base it's a new press kit, which gets a key of its own.
		await write(target.rkey, {
			changes: { title: 'Taken over', access: values().access! },
			createdAt: now,
			updatedAt: now
		});
		const made = await publish(CODJ, target.rkey);
		expect(made).toMatchObject({ kind: 'published', epk: { record: { performer: f.team.uri, title: 'Taken over' } } });
		expect(published(target.rkey).value).toMatchObject({ performer: other.uri, title: 'Clubs' });
	});

	it('never has the root write a draft under a key someone picked, and lists a new draft apart from the press kits', async () => {
		const epk = await f.publish(DJ);
		const space = f.team.draftSpace!;
		await save(CODJ, epk.rkey, { title: 'Clubs 2027' });
		f.t.capable.delete(CODJ);

		// CODJ's own draft is keyed by the press kit; written on their behalf now, the root's gets a key of its own.
		await save(CODJ, epk.rkey, { title: 'Clubs 2028' });
		const [written] = f.t.net.spaceRecordsIn(space, ROOT);
		expect(written.uri).not.toContain(epk.rkey);
		expect(written.value).toMatchObject({ onBehalfOf: CODJ, changes: { title: 'Clubs 2028' } });

		// A draft with no base under a published press kit's key is still a new press kit's.
		const now = new Date().toISOString();
		await f.t.epks.drafts.index({
			space,
			uri: `${space}/${DJ}/${COLLECTION.epkDraft}/${epk.rkey}`,
			repoDid: DJ,
			rkey: epk.rkey,
			cid: 'c',
			value: { changes: { title: 'Fresh' }, createdAt: now, updatedAt: now }
		});
		const dashboard = await f.t.epks.dashboard(f.team);
		expect(dashboard.kits[0].drafts.map((draft) => draft.author.did)).not.toContain(DJ);
		expect(dashboard.drafts).toMatchObject([{ author: { did: DJ }, status: 'new' }]);
	});

	it("indexes drafts synced from a backstage, by the manager they're for", async () => {
		const epk = await f.publish(DJ);
		const space = f.team.draftSpace!;
		const now = new Date().toISOString();

		const draft = {
			changes: { title: 'Synced' },
			base: { uri: epk.uri, cid: epk.cid },
			createdAt: now,
			updatedAt: now
		};

		const index = (repoDid: string, rkey: string, value: JsonObject) =>
			f.t.epks.drafts.index({
				space,
				uri: `${space}/${repoDid}/${COLLECTION.epkDraft}/${rkey}`,
				repoDid,
				rkey,
				cid: 'c',
				value
			});

		await index(CODJ, epk.rkey, draft);
		await index(ROOT, '3mynzwtu72z2t', { ...draft, onBehalfOf: DJ });
		// The root's draft naming nobody, a manager's under another press kit's key, and one of another account's press kit.
		await index(ROOT, '3mynzwtu72z2u', draft);
		await index(CODJ, '3mynzwtu72z2v', draft);
		await index(CODJ, epk.rkey, { ...draft, base: { uri: `at://${DJ}/${COLLECTION.epk}/${epk.rkey}`, cid: 'c' } });

		const drafts = (await f.t.epks.dashboard(f.team)).kits[0].drafts;
		expect(drafts.map((entry) => `${entry.author.did} ${entry.repo} ${entry.fields.join()}`).sort()).toEqual([
			`${CODJ} ${CODJ} title`,
			`${DJ} ${ROOT} title`
		]);

		await f.t.epks.drafts.unindex(drafts[0].uri);
		expect((await f.t.epks.dashboard(f.team)).kits[0].drafts).toHaveLength(1);
	});
});

describe('EpkDrafts edges', () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;

	beforeEach(async () => {
		f = await pressKitServices();
	});
	afterEach(async () => {
		vi.restoreAllMocks();
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	const backstageDrafts = () => f.t.net.spaceRecordsIn(f.team.draftSpace!);

	it('saves nothing when the form matches the published press kit, and discards a draft that was never saved', async () => {
		const epk = await f.publish(DJ);
		const dj = await f.t.viewer(DJ);

		expect(await f.t.epks.drafts.save(dj, f.team, { rkey: epk.rkey, cid: epk.cid, values: values() })).toBeNull();
		await f.t.epks.drafts.discard(dj, f.team, epk.rkey);
		expect(backstageDrafts()).toEqual([]);
	});

	it('has no draft to discard or publish for a DJ before their space starts', async () => {
		const stranger = await f.t.viewer(STRANGER);
		const team = await f.t.teams.forDj(STRANGER);

		await f.t.epks.drafts.discard(stranger, team, '3kxxxxxxxxx22');
		await expect(f.t.epks.drafts.publish(stranger, team, '3kxxxxxxxxx22')).rejects.toThrow('That draft does not exist');
		expect((await f.t.teams.forDj(STRANGER)).key).toBeNull();
	});

	it('passes on a PDS failure while publishing other than a lost race, keeping the draft', async () => {
		const epk = await f.publish(DJ);
		const dj = await f.t.viewer(DJ);
		await f.t.epks.drafts.save(dj, f.team, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: values({ title: 'Clubs 2027' })
		});
		vi.spyOn(FakeRootClient.prototype, 'putRecord').mockRejectedValueOnce(new XRPCError(502, 'UpstreamFailure'));

		await expect(f.t.epks.drafts.publish(dj, f.team, epk.rkey)).rejects.toMatchObject({ status: 502 });
		expect(backstageDrafts()).toHaveLength(1);
	});

	it('serves the photos a draft names, and nothing for one it does not or without a blob reader', async () => {
		const epk = await f.publish(DJ);
		const square = await f.photo(CODJ, 'square');

		const draft = await f.t.epks.drafts.save(await f.t.viewer(CODJ), f.team, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: values({ photos: [square] })
		});

		const cid = square.image.ref.$link;

		const found = await f.t.epks.drafts.photo(f.team, draft!, cid);
		expect(found && new TextDecoder().decode(found.bytes)).toBe('square');
		expect(await f.t.epks.drafts.photo(f.team, draft!, 'bafkreinotthere')).toBeNull();

		const blind = new EpkService(
			{ ...f.t.core, fetchSpaceBlob: undefined },
			f.t.teams,
			f.t.indexedRepo,
			async (id) => id
		);

		expect(await blind.drafts.photo(f.team, draft!, cid)).toBeNull();
	});

	it("doesn't index a draft outside the root's backstages, or one that isn't a draft", async () => {
		const epk = await f.publish(DJ);
		const space = f.team.draftSpace!;
		const now = new Date().toISOString();
		const elsewhere = space.replace(ROOT, STRANGER);

		const draft = {
			changes: { title: 'Synced' },
			base: { uri: epk.uri, cid: epk.cid },
			createdAt: now,
			updatedAt: now
		};

		const index = (into: string, value: JsonObject) =>
			f.t.epks.drafts.index({
				space: into,
				uri: `${into}/${CODJ}/${COLLECTION.epkDraft}/${epk.rkey}`,
				repoDid: CODJ,
				rkey: epk.rkey,
				cid: 'c',
				value
			});

		await index(elsewhere, draft);
		await index(space, { changes: { title: 'No dates' } });
		expect(await f.t.db.selectFrom('epkDraft').selectAll().execute()).toEqual([]);
	});

	it('leaves out a stored draft that no longer parses', async () => {
		const epk = await f.publish(DJ);
		await f.t.epks.drafts.save(await f.t.viewer(CODJ), f.team, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: values({ title: 'Clubs 2027' })
		});
		// As a row an older version of the app indexed would read now.
		await f.t.db.updateTable('epkDraft').set({ record: '{"changes":1}' }).execute();

		expect((await f.t.epks.dashboard(f.team)).kits[0].drafts).toEqual([]);
	});
});
