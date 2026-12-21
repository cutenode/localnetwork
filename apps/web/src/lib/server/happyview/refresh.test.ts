import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { COLLECTION } from '#lib/nsid.ts';
import { createTestServices } from '../testing/core';
import { writtenLog } from '../testing/written-log';
import { HappyViewClient } from './client';
import { refreshForScript } from './refresh';

/** A backfill job's body: the accounts it names, if any. */
const BACKFILL = z.object({ collection: z.string(), dids: z.array(z.string()).optional() });

describe('re-reading a collection for a new record script', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices();
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const managers = Array.from({ length: 10 }, (_, i) => `did:plc:manager${i}`);

	/**
	 * A HappyView that answers backfills, and turns away a job that names any account in `refuse`. With `hosted`, it
	 * refuses every job naming accounts the way the hosted instance does since HappyView 3.0.0-beta.43.
	 */
	function happyView(refuse = new Set<string>(), hosted = false) {
		/** The accounts each backfill job named, in the order they came. */
		const jobs: z.infer<typeof BACKFILL>[] = [];
		let polls = 0;

		const client = new HappyViewClient({
			url: 'http://happyview.test',
			apiKey: 'hv_test',
			fetch: async (input, init) => {
				const request = new Request(input, init);
				const { pathname } = new URL(request.url);

				if (pathname === '/admin/backfill/status') polls += 1;

				if (pathname !== '/admin/backfill') return Response.json([]);
				const job = BACKFILL.parse(await request.json());
				jobs.push(job);

				if (hosted && job.dids)
					return Response.json(
						{ error: `${job.collection} is backfilled as a whole, not per account` },
						{ status: 400 }
					);

				return job.dids?.some((did) => refuse.has(did))
					? new Response('no', { status: 500 })
					: Response.json({ id: `job${jobs.length}`, status: 'running' }, { status: 201 });
			}
		});

		const backfilled = () => jobs.flatMap(({ collection, dids = [] }) => dids.map((did) => `${collection} ${did}`));

		return { client, jobs, backfilled, polls: () => polls };
	}

	it("re-reads every account's records once per script version, in one job, without waiting for it", async () => {
		const hv = happyView();

		const refresh = (version: string) =>
			refreshForScript(t.core, hv.client, {
				collection: COLLECTION.djSet,
				version,
				accounts: async () => managers
			});

		await refresh('v1');
		expect(hv.backfilled().toSorted()).toEqual(managers.map((did) => `${COLLECTION.djSet} ${did}`).toSorted());
		expect(hv.jobs).toHaveLength(1);
		expect(hv.polls()).toBe(0);

		await refresh('v1');
		expect(hv.backfilled()).toHaveLength(10);
		await refresh('v2');
		expect(hv.backfilled()).toHaveLength(20);
	});

	it('starts one job per 500 accounts', async () => {
		const hv = happyView();
		const accounts = Array.from({ length: 1_200 }, (_, i) => `did:plc:account${i}`);

		await refreshForScript(t.core, hv.client, {
			collection: COLLECTION.djSet,
			version: 'v1',
			accounts: async () => accounts
		});

		expect(hv.jobs.map(({ dids }) => dids?.length)).toEqual([500, 500, 200]);
		expect(hv.jobs.flatMap(({ dids = [] }) => dids)).toEqual(accounts);
	});

	it('leaves finding the accounts to HappyView when given none, in one job per script version', async () => {
		const hv = happyView();

		const refresh = (version: string) =>
			refreshForScript(t.core, hv.client, { collection: COLLECTION.follow, version });

		await refresh('v1');
		await refresh('v1');
		expect(hv.jobs).toStrictEqual([{ collection: COLLECTION.follow }]);
		await refresh('v2');
		expect(hv.jobs).toHaveLength(2);
	});

	it('keeps each collection to its own script version', async () => {
		const hv = happyView();

		const refresh = (collection: string) =>
			refreshForScript(t.core, hv.client, {
				collection,
				version: 'v1',
				accounts: async () => managers
			});

		await refresh(COLLECTION.djSet);
		await refresh(COLLECTION.epk);
		await refresh(COLLECTION.djSet);
		expect(hv.backfilled().filter((entry) => entry.startsWith(`${COLLECTION.epk} `))).toHaveLength(10);
		expect(hv.backfilled()).toHaveLength(20);
	});

	it('asks once per script version when HappyView refuses to re-read accounts, and says so', async () => {
		const hv = happyView(new Set(), true);
		const { logger, notes } = writtenLog('info');

		const refresh = () =>
			refreshForScript({ ...t.core, logger }, hv.client, {
				collection: COLLECTION.djSet,
				version: 'v1',
				accounts: async () => managers
			});

		await refresh();
		await refresh();
		expect(hv.jobs).toHaveLength(1);
		expect(notes().map(({ message, collection }) => [message, collection])).toContainEqual([
			'HappyView re-reads no account of this collection',
			COLLECTION.djSet
		]);
		expect(notes().filter((note) => note.message === 'could not have HappyView re-read a collection')).toEqual([]);
	});

	it('tries again until every re-read has started', async () => {
		const refuse = new Set([managers[3]]);
		const hv = happyView(refuse);

		const refresh = () =>
			refreshForScript(t.core, hv.client, {
				collection: COLLECTION.djSet,
				version: 'v1',
				accounts: async () => managers
			});

		await refresh();
		await refresh();
		expect(hv.backfilled()).toHaveLength(20);
		refuse.clear();
		await refresh();
		await refresh();
		expect(hv.backfilled()).toHaveLength(30);
	});
});
