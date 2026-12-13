import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import type { Mix, StrongRef } from '#lib/types.ts';
import { UserError } from '../core';
import { HappyViewClient } from '../happyview/client';
import { createTestServices } from '../testing/core';
import { BERLIN, listedDj } from '../testing/performers';
import { SetService } from './sets';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const STRANGER = 'did:plc:stranger';

/** A CID a set could have, for links to sets HappyView never answers about. */
const SET_CID = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';

describe('linked sets', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	/** What locallibrary's `sets publish` writes, straight to the DJ's repo, reaching HappyView over Jetstream. */
	const publishSet = (did: string, rkey: string, title: string): Promise<StrongRef> =>
		t.net.client(did).putRecord({
			collection: COLLECTION.djSet,
			rkey,
			record: { $type: COLLECTION.djSet, title, date: '2026-09-01', tracks: [{}], createdAt: '2026-09-02T00:00:00Z' }
		});

	const mix = (set?: StrongRef, title = 'Warehouse'): Mix => ({
		title,
		url: 'https://mixes.test/warehouse',
		...(set && { set })
	});

	/** HappyView hears the set is deleted. */
	const dropSet = (did: string, rkey: string) =>
		t.net.onRecord({ did, collection: COLLECTION.djSet, rkey, cid: '', record: null });

	const isGone = /The set linked to “Warehouse” isn't published anymore/;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, STRANGER] });
		await listedDj(t, ADMIN, DJ, { name: 'Linked' });
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it("lists a DJ's published sets for the picker, and finds a mix's set by its link", async () => {
		const set = await publishSet(DJ, '3kset', 'Closing');
		const view = { ...set, title: 'Closing', date: '2026-09-01', trackCount: 1 };

		expect(await t.sets.published([DJ])).toEqual([view]);
		expect(await t.sets.linked([set])).toEqual(new Map([[set.uri, view]]));
		expect(await t.sets.published([STRANGER])).toEqual([]);
	});

	describe('on a profile', () => {
		const stored = () => t.net.records.get(`${DJ}|${COLLECTION.profile}|self`)!;

		const save = async (mixes: Mix[]) =>
			t.profiles.save(await t.viewer(DJ), {
				basics: { name: 'Linked', location: BERLIN },
				performer: { mixes },
				avatar: 'keep',
				swap: stored().cid
			});

		it("refuses a new link to a set that isn't there, isn't a set, or is someone else's", async () => {
			await listedDj(t, ADMIN, STRANGER, { name: 'Stranger' });
			const theirs = await publishSet(STRANGER, '3kset', 'Not theirs');
			const { cid } = stored();

			await expect(save([mix(theirs)])).rejects.toThrow('“Warehouse” links a set by someone else');
			await expect(save([mix({ uri: `at://${DJ}/${COLLECTION.djSet}/gone`, cid: theirs.cid })])).rejects.toThrow(
				isGone
			);
			await expect(save([mix({ uri: stored().uri, cid })])).rejects.toThrow(
				"“Warehouse” links something that isn't a set"
			);
			expect(stored().cid).toBe(cid);
		});

		it('keeps a link it has as it is, even once the set is gone', async () => {
			const set = await publishSet(DJ, '3kset', 'Closing');
			await save([mix(set)]);
			await dropSet(DJ, '3kset');

			await save([mix(set, 'Renamed')]);
			expect(stored().value).toHaveProperty('performer.mixes', [mix(set, 'Renamed')]);

			// Another version of it is a new link.
			await expect(save([mix({ ...set, cid: SET_CID })])).rejects.toThrow(isGone);
		});
	});

	it("says so when HappyView can't answer: the picker and a mix's set get null, and saving asks to try again", async () => {
		const down = new SetService(
			t.core,
			new HappyViewClient({ url: 'http://happyview.test', fetch: async () => new Response('down', { status: 503 }) })
		);

		const set = { uri: `at://${DJ}/${COLLECTION.djSet}/3kset`, cid: SET_CID };

		expect(await down.published([DJ])).toBeNull();
		expect(await down.linked([set])).toBeNull();
		expect(await down.published([])).toEqual([]);
		await expect(down.assertLinkable({ mixes: [mix(set)] }, undefined, [DJ])).rejects.toEqual(
			new UserError("Couldn't check the linked sets. Try again in a minute.", 503)
		);
	});

	it("passes on an answer that doesn't fit the query's lexicon, rather than reading it as HappyView being down", async () => {
		const asked: string[] = [];

		const garbled = new SetService(
			t.core,
			new HappyViewClient({
				url: 'http://happyview.test',
				fetch: async (input, init) => {
					asked.push(new URL(new Request(input, init).url).pathname);

					return Response.json({ sets: 'garbled' });
				}
			})
		);

		const set = { uri: `at://${DJ}/${COLLECTION.djSet}/3kset`, cid: SET_CID };

		for (const call of [
			() => garbled.published([DJ]),
			() => garbled.linked([set]),
			() => garbled.assertLinkable({ mixes: [mix(set)] }, undefined, [DJ])
		])
			await expect(call()).rejects.toThrow(/Output/);
		expect(asked).toEqual([`/xrpc/${DIRECTORY.listSets}`, ...Array(2).fill(`/xrpc/${DIRECTORY.getSets}`)]);

		// No links, no lookup.
		expect(await garbled.linked([])).toEqual(new Map());
		expect(asked).toHaveLength(3);
	});

	it("has HappyView re-read an account's sets at most every ten minutes, and again after a failure", async () => {
		const calls: string[] = [];
		let failing = true;

		const admin = new HappyViewClient({
			url: 'http://happyview.test',
			apiKey: 'hv_test',
			fetch: async (input) => {
				const { pathname } = new URL(input instanceof Request ? input.url : input);
				calls.push(pathname);

				if (pathname === '/admin/backfill')
					return failing ? new Response('no', { status: 500 }) : Response.json({ id: 'job', status: 'running' });

				if (pathname === '/admin/backfill/status') return Response.json([{ id: 'job', status: 'completed' }]);

				return Response.json({ sets: [] });
			}
		});

		const sets = new SetService(t.core, admin);
		const backfills = () => calls.filter((path) => path === '/admin/backfill').length;

		expect(await sets.published([DJ])).toEqual([]);
		expect(backfills()).toBe(1);
		failing = false;
		await sets.published([DJ]);
		expect(backfills()).toBe(2);
		await sets.published([DJ]);
		expect(backfills()).toBe(2);
		expect(calls).toContain('/admin/backfill/status');
	});

	it('lists sets only once a re-read already running for the account is done', async () => {
		const calls: string[] = [];

		const admin = new HappyViewClient({
			url: 'http://happyview.test',
			apiKey: 'hv_test',
			fetch: async (input) => {
				const { pathname } = new URL(input instanceof Request ? input.url : input);
				calls.push(pathname);

				if (pathname === '/admin/backfill') return Response.json({ id: 'job', status: 'running' });

				if (pathname === '/admin/backfill/status') return Response.json([{ id: 'job', status: 'completed' }]);

				return Response.json({ sets: [] });
			}
		});

		const sets = new SetService(t.core, admin);
		const running = sets.refresh([DJ]);

		await sets.published([DJ]);
		await running;
		expect(calls).toEqual(['/admin/backfill', '/admin/backfill/status', `/xrpc/${DIRECTORY.listSets}`]);
	});

	it("tries a picker's re-read again when HappyView says it failed", async () => {
		const calls: string[] = [];

		const admin = new HappyViewClient({
			url: 'http://happyview.test',
			apiKey: 'hv_test',
			fetch: async (input) => {
				const { pathname } = new URL(input instanceof Request ? input.url : input);
				calls.push(pathname);

				if (pathname === '/admin/backfill') return Response.json({ id: 'job', status: 'running' });

				if (pathname === '/admin/backfill/status') return Response.json([{ id: 'job', status: 'failed' }]);

				return Response.json({ sets: [] });
			}
		});

		const sets = new SetService(t.core, admin);
		await sets.published([DJ]);
		await sets.published([DJ]);
		expect(calls.filter((path) => path === '/admin/backfill')).toHaveLength(2);
	});
});
