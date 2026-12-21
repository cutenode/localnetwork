import { cidForLex } from '@atproto/lex-cbor';
import { jsonToLex } from '@atproto/lex-json';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COLLECTION, DIRECTORY } from '#lib/nsid.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import { silentLogger } from '../logger';
import { writtenLog } from '../testing/written-log';
import { FakeHappyView } from '../testing/happyview';
import { HappyViewClient } from './client';
import { IndexedRepo, reindex } from './indexed';

const DJ = 'did:plc:dj';

/** A HappyView with an API key over `hv`, recording each query and backfill it gets. */
function admin(hv: FakeHappyView) {
	const calls: string[] = [];

	const client = new HappyViewClient({
		url: 'http://happyview.test',
		apiKey: 'hv_test',
		fetch: async (input, init) => {
			const request = new Request(input, init);
			const { pathname } = new URL(request.url);

			if (pathname !== '/admin/backfill') {
				calls.push(pathname);

				return hv.fetch(request);
			}

			const backfill = z.object({ collection: z.string(), dids: z.array(z.string()) });
			const { collection, dids } = backfill.parse(await request.json());
			calls.push(`backfill ${collection} ${dids.join(' ')}`);

			return Response.json({ id: 'job', status: 'running' });
		}
	});

	return { client, calls };
}

/** Delivers a DJ's set like Jetstream would. Returns its URI and CID. */
async function publishSet(hv: FakeHappyView, rkey: string) {
	const record = { $type: COLLECTION.djSet, date: '2026-10-01', tracks: [], createdAt: '2026-10-02T00:00:00.000Z' };
	const cid = (await cidForLex(jsonToLex(record))).toString();
	await hv.ingest({ did: DJ, collection: COLLECTION.djSet, rkey, cid, record });

	return { uri: `at://${DJ}/${COLLECTION.djSet}/${rkey}`, cid };
}

describe('IndexedRepo', () => {
	it('looks up any number of records, 25 at a time, each once', async () => {
		const hv = new FakeHappyView('did:plc:root');
		const { client, calls } = admin(hv);
		const repo = new IndexedRepo(client, silentLogger);
		const sets = await Promise.all(Array.from({ length: 30 }, (_, i) => publishSet(hv, `3set${i}`)));
		const uris = sets.map((set) => set.uri);

		const found = await repo.getRecords([...uris, uris[0], `at://${DJ}/${COLLECTION.djSet}/missing`]);

		expect([...found.keys()].toSorted()).toEqual(uris.toSorted());
		expect(found.get(sets[0].uri)?.cid).toBe(sets[0].cid);
		expect(calls).toEqual([`/xrpc/${DIRECTORY.getRecords}`, `/xrpc/${DIRECTORY.getRecords}`]);
		expect(await repo.getRecord(DJ, COLLECTION.djSet, 'missing')).toBeNull();
	});

	it("lists all of an account's records a page at a time, or up to a number of pages", async () => {
		const hv = new FakeHappyView('did:plc:root');
		const { client, calls } = admin(hv);
		const repo = new IndexedRepo(client, silentLogger);

		// Pages of 2 show the same paging as pages of 100, with a record script run per record instead of hundreds.
		const sets = await Promise.all(Array.from({ length: 5 }, (_, i) => publishSet(hv, `3set${i}`)));

		const all = await repo.listAll(DJ, COLLECTION.djSet, { limit: 2 });
		expect(all.map((record) => record.uri)).toEqual(sets.map((set) => set.uri).toReversed());
		expect(calls).toEqual(Array.from({ length: 3 }, () => `/xrpc/${DIRECTORY.listRecords}`));
		expect(await repo.listAll(DJ, COLLECTION.djSet, { limit: 2, pages: 1 })).toHaveLength(2);
	});

	it("waits for a write HappyView serves, and has it re-read the account's repo for one it doesn't", async () => {
		const hv = new FakeHappyView('did:plc:root');
		const { client, calls } = admin(hv);
		const repo = new IndexedRepo(client, silentLogger, 0);
		const set = await publishSet(hv, '3set');

		await repo.awaitWrite(DJ, COLLECTION.djSet, '3set', set.cid);
		await repo.awaitWrite(DJ, COLLECTION.djSet, 'gone', null);
		expect(calls.filter((call) => call.startsWith('backfill'))).toEqual([]);

		await repo.awaitWrite(DJ, COLLECTION.djSet, '3set', null);
		await repo.awaitWrite(DJ, COLLECTION.djSet, '3set', 'bafynewer');
		expect(calls.filter((call) => call.startsWith('backfill'))).toEqual([
			`backfill ${COLLECTION.djSet} ${DJ}`,
			`backfill ${COLLECTION.djSet} ${DJ}`
		]);
	});

	it("starts no re-read for a write while pauseBackfills is on, saying so, and does once it's off", async () => {
		const hv = new FakeHappyView('did:plc:root');
		const { client, calls } = admin(hv);
		let paused = true;
		const flags = { evaluate: async () => ({ ...flagsOff, pauseBackfills: paused }) };
		const { logger, notes } = writtenLog('info');
		const repo = new IndexedRepo(client, logger, 0, flags);
		const backfills = () => calls.filter((call) => call.startsWith('backfill'));

		await repo.awaitWrite(DJ, COLLECTION.djSet, '3set', 'bafynewer');
		await repo.getRecordOrReindex(DJ, COLLECTION.djSet, 'missing');
		await reindex(client, logger, flags, COLLECTION.follow, [DJ]);

		expect(backfills()).toEqual([]);
		expect(
			notes()
				.filter((note) => note.flag === 'pauseBackfills')
				.map((note) => note.collection)
		).toEqual([COLLECTION.djSet, COLLECTION.djSet, COLLECTION.follow]);

		paused = false;
		await repo.awaitWrite(DJ, COLLECTION.djSet, '3set', 'bafynewer');
		await reindex(client, logger, flags, COLLECTION.follow, [DJ]);

		expect(backfills()).toEqual([`backfill ${COLLECTION.djSet} ${DJ}`, `backfill ${COLLECTION.follow} ${DJ}`]);
	});

	it('says HappyView re-read nothing when it refuses to re-read the account, and waits for no job', async () => {
		const hv = new FakeHappyView('did:plc:root');
		hv.repo = () => [];
		hv.refusesAccounts = true;
		const client = new HappyViewClient({ url: 'http://happyview.test', apiKey: 'hv_test', fetch: hv.fetch });
		const { logger, notes } = writtenLog('info');

		await reindex(client, logger, undefined, COLLECTION.djSet, [DJ], 60_000);

		expect(notes().map(({ level, message, collection }) => [level, message, collection])).toEqual([
			['info', 'HappyView re-reads no account of this collection', COLLECTION.djSet]
		]);
	});
});
