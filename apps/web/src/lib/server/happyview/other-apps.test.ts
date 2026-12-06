import { cidForLex } from '@atproto/lex-cbor';
import { type JsonObject, jsonToLex } from '@atproto/lex-json';
import { describe, expect, it } from 'vitest';
import { USERINPUT } from '#lib/bug-report.ts';
import {
	BSKY_FOLLOW,
	BSKY_PROFILE,
	CALENDAR_EVENT,
	CALENDAR_RSVP,
	COLLECTION,
	KEYTRACE_CLAIM,
	VERIFICATION
} from '#lib/nsid.ts';
import { FakeHappyView, type RecordEvent } from '../testing/happyview';
import { type DirectoryRecord, HappyViewClient } from './client';

// The record gates for the other apps' collections HappyView keeps for the site: Bluesky's verifications, profiles and
// follows, Keytrace's proofs, and userinput.app's space.

const ROOT = 'did:plc:root';

const DJ = 'did:plc:dj';

const SPACE = `at://did:plc:userinput/${USERINPUT.space}/3kspace`;

/** A record event as Jetstream would bring it, with `$type` set and its real CID. */
async function event(did: string, collection: string, rkey: string, record: JsonObject): Promise<RecordEvent> {
	const value = { $type: collection, ...record };

	return { did, collection, rkey, cid: (await cidForLex(jsonToLex(value))).toString(), record: value };
}

/** Ingests a record and returns its URI. */
async function ingest(hv: FakeHappyView, did: string, collection: string, rkey: string, record: JsonObject) {
	await hv.ingest(await event(did, collection, rkey, record));

	return `at://${did}/${collection}/${rkey}`;
}

/** What HappyView serves of `uris`, read the way the app reads it. */
async function stored(hv: FakeHappyView, uris: string[]): Promise<DirectoryRecord[]> {
	return (await new HappyViewClient({ url: 'http://happyview.test', fetch: hv.fetch }).query('getRecords', { uris }))
		.records;
}

const values = async (hv: FakeHappyView, uris: string[]) => (await stored(hv, uris)).map((record) => record.value);

/** A root project managed by `managers`. */
const project = (hv: FakeHappyView, rkey: string, managers: string[]) =>
	ingest(hv, ROOT, COLLECTION.project, rkey, {
		slug: rkey,
		profile: { name: rkey, kind: 'solo', genres: [], location: { city: 'Berlin', country: 'DE' } },
		managers,
		status: 'active',
		revision: 1,
		createdBy: ROOT,
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z'
	});

/** A Local Network profile for `did`. */
const writeProfile = (hv: FakeHappyView, did: string) =>
	ingest(hv, did, COLLECTION.profile, 'self', {
		basics: { name: 'Mara' },
		createdAt: '2026-01-01T00:00:00.000Z',
		updatedAt: '2026-01-01T00:00:00.000Z'
	});

const verification = (subject: string) => ({
	subject,
	handle: 'neon.example',
	displayName: 'Neon Tide',
	createdAt: '2026-01-01T00:00:00.000Z'
});

describe('verification record script', () => {
	it("keeps only the root's verifications, as written", async () => {
		const hv = new FakeHappyView(ROOT);
		const root = await ingest(hv, ROOT, VERIFICATION, '3kroot', verification(DJ));
		const other = await ingest(hv, 'did:plc:other', VERIFICATION, '3kother', verification(DJ));

		expect(await values(hv, [root, other])).toEqual([{ $type: VERIFICATION, ...verification(DJ) }]);
		await hv.ingest({ did: ROOT, collection: VERIFICATION, rkey: '3kroot', cid: '', record: null });
		expect(await stored(hv, [root])).toEqual([]);
	});
});

describe('profile record script', () => {
	const profile = { displayName: 'Neon Tide', description: 'Rolling techno', pronouns: 'they/them' };

	it("keeps every account's profile as written, at the key self only", async () => {
		const hv = new FakeHappyView(ROOT);
		// An ordinary account, with no profile here, no verification and no project, is kept like any other.
		const stranger = await ingest(hv, 'did:plc:stranger', BSKY_PROFILE, 'self', profile);
		const other = await ingest(hv, DJ, BSKY_PROFILE, 'other', profile);

		expect((await stored(hv, [stranger, other])).map((record) => record.uri)).toEqual([stranger]);
		expect(await values(hv, [stranger])).toEqual([{ $type: BSKY_PROFILE, ...profile }]);

		await ingest(hv, 'did:plc:stranger', BSKY_PROFILE, 'self', { description: 'No name' });
		expect(await values(hv, [stranger])).toEqual([{ $type: BSKY_PROFILE, description: 'No name' }]);
		await hv.ingest({ did: 'did:plc:stranger', collection: BSKY_PROFILE, rkey: 'self', cid: '', record: null });
		expect(await stored(hv, [stranger])).toEqual([]);
	});
});

const follow = (subject: string) => ({ subject, createdAt: '2026-01-01T00:00:00.000Z', via: { uri: 'x', cid: 'y' } });

const epk = (projectUri: string, access: JsonObject) => ({
	project: projectUri,
	title: 'Clubs',
	access,
	createdAt: '2026-01-01T00:00:00.000Z'
});

describe('follow record script', () => {
	it('keeps the follows of the managers of a project with a press kit that reads them, with just the subject and when', async () => {
		const hv = new FakeHappyView(ROOT);
		const harbour = await project(hv, 'harbour', [DJ, 'did:plc:codj']);
		const quiet = await project(hv, 'quiet', ['did:plc:same']);
		const reads = { bookedWith: 'auto', following: 'auto', promoters: 'review', anyone: 'review' };
		// The root holds press kits; any of the project's managers' follows count, not just one maker's.
		await ingest(hv, ROOT, COLLECTION.epk, 'reads', epk(harbour, reads));
		// The rule only matters where it differs from anyone's.
		await ingest(hv, ROOT, COLLECTION.epk, 'same', epk(quiet, { ...reads, anyone: 'auto' }));

		const uris = [];

		for (const did of [DJ, 'did:plc:codj', 'did:plc:same', 'did:plc:stranger'])
			uris.push(await ingest(hv, did, BSKY_FOLLOW, '3kfollow', follow('did:plc:friend')));
		uris.push(await ingest(hv, DJ, BSKY_FOLLOW, '3kodd', { subject: 7, createdAt: '2026-01-01' }));

		expect((await stored(hv, uris)).map((record) => record.uri)).toEqual(uris.slice(0, 2));
		expect(await values(hv, [uris[0]])).toEqual([{ subject: 'did:plc:friend', createdAt: '2026-01-01T00:00:00.000Z' }]);

		await hv.ingest({ did: DJ, collection: BSKY_FOLLOW, rkey: '3kfollow', cid: '', record: null });
		expect((await stored(hv, uris)).map((record) => record.uri)).toEqual([uris[1]]);
	});
});

describe('calendar event record script', () => {
	it("keeps the root's calendar events and those by an account with a Local Network profile, as written", async () => {
		const hv = new FakeHappyView(ROOT);
		const night = { name: 'Tidal Hours', createdAt: '2026-01-01T00:00:00.000Z' };
		await writeProfile(hv, DJ);

		const uris = [
			await ingest(hv, ROOT, CALENDAR_EVENT, '3kroot', night),
			await ingest(hv, DJ, CALENDAR_EVENT, '3kdj', night),
			await ingest(hv, 'did:plc:stranger', CALENDAR_EVENT, '3kstranger', night)
		];

		expect((await stored(hv, uris)).map((record) => record.uri)).toEqual(uris.slice(0, 2));
		expect(await values(hv, [uris[1]])).toEqual([{ $type: CALENDAR_EVENT, ...night }]);
	});
});

describe('Keytrace claim record script', () => {
	const claim = { type: 'instagram', claimUri: 'https://instagram.com/mara', identity: { subject: 'mara' } };

	it("keeps every account's proofs as written, with no script variable set, until they're deleted", async () => {
		const hv = new FakeHappyView(ROOT);
		delete hv.env.ROOT_DID;
		const uri = await ingest(hv, 'did:plc:stranger', KEYTRACE_CLAIM, '3kclaim', claim);

		expect(await values(hv, [uri])).toEqual([{ $type: KEYTRACE_CLAIM, ...claim }]);

		await hv.ingest({ did: 'did:plc:stranger', collection: KEYTRACE_CLAIM, rkey: '3kclaim', cid: '', record: null });
		expect(await stored(hv, [uri])).toEqual([]);
	});

	it("never stand in for the account's own PDS in listProofs, which has the proof gone or doesn't answer", async () => {
		const hv = new FakeHappyView(ROOT);
		const did = 'did:plc:abcdefghijklmnopqrstuvwx';
		const uri = await ingest(hv, did, KEYTRACE_CLAIM, '3kclaim', claim);
		const client = new HappyViewClient({ url: 'http://happyview.test', fetch: hv.fetch });

		const service = [
			{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }
		];

		let status = 200;
		hv.web = (url) =>
			url.startsWith('https://plc.directory/')
				? { status: 200, body: { id: did, service } }
				: { status, body: { records: [] } };

		expect(await stored(hv, [uri])).toHaveLength(1);
		expect(await client.query('listProofs', { actor: did })).toEqual({ records: [] });
		status = 503;
		await expect(client.query('listProofs', { actor: did })).rejects.toThrow('could not list dev.keytrace.claim');
	});
});

describe('userinput.app space record script', () => {
	const space = { name: 'Local Network', createdAt: '2026-01-01T00:00:00.000Z' };

	it('keeps only the space bug reports post to, and none without one', async () => {
		const hv = new FakeHappyView(ROOT, { userinputSpace: SPACE });
		const ours = await ingest(hv, 'did:plc:userinput', USERINPUT.space, '3kspace', space);
		const other = await ingest(hv, 'did:plc:userinput', USERINPUT.space, '3kother', space);

		expect(await values(hv, [ours, other])).toEqual([{ $type: USERINPUT.space, ...space }]);

		const none = new FakeHappyView(ROOT);
		await ingest(none, 'did:plc:userinput', USERINPUT.space, '3kspace', space);
		expect(await stored(none, [ours])).toEqual([]);
	});
});

describe('follow, calendar event and RSVP record scripts', () => {
	it('let a delete through before reading the script variables, so it applies with none set', async () => {
		const hv = new FakeHappyView(ROOT);
		await writeProfile(hv, DJ);
		const harbour = await project(hv, 'harbour', [DJ]);
		await ingest(hv, ROOT, COLLECTION.epk, 'reads', epk(harbour, { following: 'auto', anyone: 'review' }));
		const subject = { uri: `at://${ROOT}/${CALENDAR_EVENT}/3kwinter`, cid: 'bafyreicopy' };

		const uris = [
			await ingest(hv, DJ, BSKY_FOLLOW, '3kgone', follow('did:plc:friend')),
			await ingest(hv, DJ, CALENDAR_EVENT, '3kgone', { name: 'Tidal Hours', createdAt: '2026-01-01T00:00:00.000Z' }),
			await ingest(hv, DJ, CALENDAR_RSVP, '3kgone', { subject, status: `${CALENDAR_RSVP}#going` })
		];

		expect(await stored(hv, uris)).toHaveLength(3);
		delete hv.env.ROOT_DID;

		for (const collection of [BSKY_FOLLOW, CALENDAR_EVENT, CALENDAR_RSVP])
			await hv.ingest({ did: DJ, collection, rkey: '3kgone', cid: '', record: null });

		expect(await stored(hv, uris)).toEqual([]);
	});
});
