import { describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { HappyViewClient } from './client';
import { syncHappyView } from './sync';

const ROOT = 'did:plc:root';

const API_KEY = 'hv_test';

/** HappyView's backfill API in memory: what it was asked to backfill, and what it was asked at all. */
class FakeAdmin {
	readonly backfills: { collection: string; dids: string[] }[] = [];
	readonly asked: string[] = [];
	/** How many status checks a backfill job reports `running` before it finishes. */
	backfillPolls = 0;
	backfillResult = 'completed';
	/** Whether the status list has forgotten every job, as it does once HappyView prunes finished ones. */
	forgotten = false;
	/** Whether it refuses a backfill of an account, as the hosted instance does since HappyView 3.0.0-beta.43. */
	refusesAccounts = false;
	statusChecks = 0;
	private polls = 0;

	readonly fetch: typeof globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		const path = new URL(request.url).pathname;
		this.asked.push(`${request.method} ${path}`);

		if (request.headers.get('authorization') !== `Bearer ${API_KEY}`) return new Response('', { status: 401 });

		if (request.method === 'GET' && path === '/admin/backfill/status') {
			this.statusChecks++;
			const status = this.polls++ < this.backfillPolls ? 'running' : this.backfillResult;

			if (this.forgotten) return Response.json([]);

			return Response.json(this.backfills.map((_, index) => ({ id: `job${index}`, status })));
		}

		if (path !== '/admin/backfill') return new Response('', { status: 404 });
		const body: (typeof this.backfills)[number] = await request.json();

		if (this.refusesAccounts)
			return Response.json({ error: `${body.collection} is backfilled as a whole, not per account` }, { status: 400 });
		this.backfills.push(body);
		this.polls = 0;

		return Response.json({ id: `job${this.backfills.length - 1}`, status: 'running' }, { status: 201 });
	};
}

const clientFor = (admin: FakeAdmin, apiKey = API_KEY) =>
	new HappyViewClient({ url: 'http://happyview.test', apiKey, fetch: admin.fetch });

describe('syncHappyView', () => {
	it("has HappyView re-read the root's DJ listings and listings, and uploads nothing", async () => {
		const admin = new FakeAdmin();

		expect(await syncHappyView(clientFor(admin), ROOT)).toEqual([]);

		expect(admin.backfills).toEqual([
			{ collection: COLLECTION.listingProfile, dids: [ROOT] },
			{ collection: COLLECTION.listing, dids: [ROOT] }
		]);
		expect(admin.asked.filter((call) => call !== 'GET /admin/backfill/status')).toEqual([
			'POST /admin/backfill',
			'POST /admin/backfill'
		]);
	});

	it('waits for the backfill, and fails when it fails', async () => {
		const admin = new FakeAdmin();
		const client = clientFor(admin);
		admin.backfillPolls = 2;

		await syncHappyView(client, ROOT);
		// For each job, two checks see it running, the third sees it done.
		expect(admin.statusChecks).toBe(6);

		admin.backfillResult = 'failed';
		await expect(syncHappyView(client, ROOT)).rejects.toThrow(
			`HappyView's backfill of ${ROOT}'s ${COLLECTION.listingProfile} failed`
		);

		// HappyView 3 pauses a job with repos still queued instead of completing it.
		admin.backfillResult = 'paused';
		await expect(syncHappyView(client, ROOT)).rejects.toThrow(
			`HappyView's backfill of ${ROOT}'s ${COLLECTION.listingProfile} paused`
		);
	});

	it("goes on when HappyView no longer lists a backfill job, as it can't have failed", async () => {
		const admin = new FakeAdmin();
		admin.forgotten = true;

		await syncHappyView(clientFor(admin), ROOT);

		expect(admin.backfills).toHaveLength(2);
		expect(admin.statusChecks).toBe(2);
	});

	it('names the collections HappyView refuses to re-read for one account, without failing or waiting', async () => {
		const admin = new FakeAdmin();
		admin.refusesAccounts = true;

		expect(await syncHappyView(clientFor(admin), ROOT)).toEqual([COLLECTION.listingProfile, COLLECTION.listing]);
		expect(admin.statusChecks).toBe(0);
	});

	it('fails without a backfill when HappyView refuses the key', async () => {
		const admin = new FakeAdmin();

		await expect(syncHappyView(clientFor(admin, 'hv_wrong'), ROOT)).rejects.toMatchObject({ status: 401 });
		expect(admin.backfills).toEqual([]);
	});
});
