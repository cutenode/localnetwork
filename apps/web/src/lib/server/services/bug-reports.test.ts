import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { USERINPUT } from '#lib/bug-report.ts';
import { RecordValidationError } from '../atproto/lexicons';
import { SCOPES } from '../atproto/oauth';
import { type Db, openDatabase } from '../db';
import { HappyViewClient, HappyViewError } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { FakeNetwork } from '../testing/fakes';
import { FakeHappyView } from '../testing/happyview';
import { AccountService } from './accounts';
import { BugReportService } from './bug-reports';

const OWNER = 'did:plc:localnetwork';

const USER = 'did:plc:reporter';

const SPACE = `at://${OWNER}/${USERINPUT.space}/3mspace`;

describe('BugReportService', () => {
	let db: Db;
	let net: FakeNetwork;
	let accounts: AccountService;
	let happyView: FakeHappyView;

	const directory = (fetch: typeof globalThis.fetch = happyView.fetch) =>
		new IndexedRepo(new HappyViewClient({ url: 'http://happyview.test', apiKey: 'hv_test', fetch }), silentLogger, 0);

	const service = (space: string | undefined, sessions = [USER], indexed = directory()) =>
		new BugReportService({
			space,
			rootDid: OWNER,
			indexed,
			userClient: async (did) => (sessions.includes(did) ? net.client(did) : null),
			accounts,
			logger: silentLogger
		});

	const signIn = (grantedScope: string) =>
		accounts.recordLogin({
			did: USER,
			handle: 'reporter.test',
			pdsUrl: null,
			grantedScope,
			spacesCapable: false,
			publicWrites: false
		});

	beforeEach(async () => {
		db = await openDatabase(':memory:');
		net = new FakeNetwork();
		accounts = new AccountService(db, silentLogger);
		happyView = new FakeHappyView('did:plc:root', { userinputSpace: SPACE });
		net.onRecord = (event) => happyView.ingest(event);
		happyView.repo = (did, collection) => net.listed(did, collection);
		await net.client(OWNER).putRecord({
			collection: USERINPUT.space,
			rkey: '3mspace',
			record: { $type: USERINPUT.space, name: 'Local Network', createdAt: '2026-10-17T00:00:00.000Z' }
		});
	});
	afterEach(() => db.destroy());

	it('is off until a space is configured', () => {
		expect(service(SPACE).enabled).toBe(true);
		expect(service(undefined).enabled).toBe(false);
	});

	it('knows whether a sign-in approved posting, which older ones never did', async () => {
		expect(await service(SPACE).canPost(USER)).toBe(false);
		await signIn('atproto');
		expect(await service(SPACE).canPost(USER)).toBe(false);
		await signIn(`atproto ${SCOPES.bugReport}`);
		expect(await service(SPACE).canPost(USER)).toBe(true);
	});

	it("posts into the space's current version from the reporter's own repo, and links to it", async () => {
		const url = await service(SPACE).post(USER, { title: 'Blank map', body: 'It never loads.' });

		const [stored] = net.records
			.entries()
			.filter(([key]) => key.startsWith(`${USER}|${USERINPUT.discussion}|`))
			.toArray();

		const space = net.records.get(`${OWNER}|${USERINPUT.space}|3mspace`)!;

		expect(url).toBe(`https://userinput.app/d/${USER}/${stored[1].uri.split('/').at(-1)}`);
		expect(stored[1].value).toMatchObject({
			$type: USERINPUT.discussion,
			space: { uri: space.uri, cid: space.cid },
			title: 'Blank map',
			body: 'It never loads.',
			tags: ['bug', 'web']
		});
	});

	it('posts nothing that breaks the lexicon', async () => {
		await expect(service(SPACE).post(USER, { title: '漢'.repeat(300), body: '' })).rejects.toBeInstanceOf(
			RecordValidationError
		);
		expect(net.records.keys().some((key) => key.startsWith(`${USER}|`))).toBe(false);
	});

	it("has HappyView re-read a space it doesn't have yet, and won't post while it's down", async () => {
		// The space from before HappyView kept spaces, which Jetstream won't bring again.
		const space = net.records.get(`${OWNER}|${USERINPUT.space}|3mspace`)!;
		happyView = new FakeHappyView('did:plc:root', { userinputSpace: SPACE });
		happyView.repo = (did, collection) => net.listed(did, collection);

		await service(SPACE).post(USER, { title: 'Blank map', body: '' });
		expect(net.records.values().find((record) => record.uri.includes(USERINPUT.discussion))?.value.space).toEqual({
			uri: space.uri,
			cid: space.cid
		});

		const down = directory(async () => new Response('down', { status: 503 }));
		await expect(service(SPACE, [USER], down).post(USER, { title: 't', body: '' })).rejects.toBeInstanceOf(
			HappyViewError
		);
	});

	it('fails without a space to point at or a session to post with', async () => {
		await expect(service(undefined).post(USER, { title: 't', body: '' })).rejects.toThrow('no userinput.app space');
		await expect(service(`at://${OWNER}/${USERINPUT.space}/gone`).post(USER, { title: 't', body: '' })).rejects.toThrow(
			'is missing'
		);
		await expect(service(SPACE, []).post(USER, { title: 't', body: '' })).rejects.toThrow('no OAuth session');
		expect(net.records.keys().some((key) => key.startsWith(`${USER}|`))).toBe(false);
	});
});
