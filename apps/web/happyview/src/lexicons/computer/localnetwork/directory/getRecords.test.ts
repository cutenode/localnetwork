import { describe, expect, it, test } from 'internal.test';
import { deliver, partyListing, ROOT } from '../../../../lib/record-testing';

const QUERY = 'computer.localnetwork.directory.getRecords';

const DJ_PROFILE = 'computer.localnetwork.dj.profile';

const LISTING = 'computer.localnetwork.listing';

/** Accounts on did:plc, each in one test, since the store lasts the whole file. */
const INDEXED_DID = 'did:plc:abcdefghijklmnopqrstuvwx';

const PLC_DID = 'did:plc:bcdefghijklmnopqrstuvwxy';

const EMPTY_DID = 'did:plc:cdefghijklmnopqrstuvwxyz';

const WEB_DID = 'did:web:dj.example.com';

describe(QUERY, () => {
	it('should answer with records of any collection in the order asked for, once each, without unknown ones', async () => {
		// Arrange
		const party = (await deliver(LISTING, ROOT, '3lbx2kq7aaa2c', partyListing('Neon Tide'))).uri;
		const stats = await djStats('did:plc:dj', '2026-10-01T00:00:00.000Z');
		const missing = 'at://did:plc:dj/computer.localnetwork.dj.set/3lbx2kq7zzz2c';

		// Act
		const response = await test.query(QUERY, { uris: [stats, missing, party, stats] });

		// Assert
		expect(response.body).toMatchObject({
			records: [
				{ uri: stats, value: { generatedAt: '2026-10-01T00:00:00.000Z' } },
				{ uri: party, value: { name: 'Neon Tide' } }
			]
		});
	});

	it('should answer from the index without asking any PDS', async () => {
		// Arrange
		test.mock('happyview.http', { get: [] });
		const stats = await djStats(INDEXED_DID, '2026-10-02T00:00:00.000Z');

		// Act
		const response = await test.query(QUERY, { uris: [stats] });

		// Assert
		expect(response.body).toMatchObject({ records: [{ uri: stats }] });
		expect(test.calls('happyview.http')).toEqual([]);
	});

	it("should read what the index lacks from the account's PDS, by did:plc or did:web, as written", async () => {
		// Arrange
		const fromWeb = { generatedAt: '2026-10-02T00:00:00.000Z' };
		const fromPlc = { generatedAt: '2026-10-01T00:00:00.000Z', unchecked: 1 };
		const web = `at://${WEB_DID}/${DJ_PROFILE}/self`;
		const plc = `at://${PLC_DID}/${DJ_PROFILE}/self`;
		test.mock('happyview.http', {
			get: [
				ok(didDocument(WEB_DID, 'https://web.example.com')),
				ok({ uri: web, cid: 'bafyreiweb', value: fromWeb }),
				ok(didDocument(PLC_DID, 'https://pds.example.com/')),
				ok({ uri: plc, cid: 'bafyreiplc', value: fromPlc })
			]
		});

		// Act
		const response = await test.query(QUERY, { uris: [web, plc, web] });

		// Assert
		expect(response.body).toEqual({
			records: [
				{ uri: web, cid: 'bafyreiweb', value: fromWeb },
				{ uri: plc, cid: 'bafyreiplc', value: fromPlc }
			]
		});
		expect(urls()).toEqual([
			'https://dj.example.com/.well-known/did.json',
			`https://web.example.com/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(WEB_DID)}&collection=${DJ_PROFILE}&rkey=self`,
			`https://plc.directory/${PLC_DID}`,
			`https://pds.example.com/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(PLC_DID)}&collection=${DJ_PROFILE}&rkey=self`
		]);
	});

	for (const [collection, rkey] of [
		['fm.plyr.track', '3n4i32tb53722'],
		['software.release.version', 'echo:0.1.0'],
		['software.release.manifest', '3n4i32tb53722']
	])
		it(`should read a ${collection} record from its PDS, which nothing indexes`, async () => {
			// Arrange
			const uri = `at://${PLC_DID}/${collection}/${rkey}`;
			const value = { title: 'Tidal Hours', audioUrl: 'https://audio.plyr.fm/audio/1f1884e652557ce1.mp3' };
			test.mock('happyview.http', {
				get: [ok(didDocument(PLC_DID, 'https://pds.example.com')), ok({ uri, cid: 'bafyreiplyr', value })]
			});

			// Act
			const response = await test.query(QUERY, { uris: [uri] });

			// Assert
			expect(response.body).toEqual({ records: [{ uri, cid: 'bafyreiplyr', value }] });
			expect(urls()[1]).toBe(
				`https://pds.example.com/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(PLC_DID)}&collection=${collection}&rkey=${encodeURIComponent(rkey)}`
			);
		});

	it('should leave out a record neither has and an account with no readable PDS', async () => {
		// Arrange
		test.mock('happyview.http', {
			get: [ok(didDocument(EMPTY_DID, 'https://pds.example.com')), missing(), missing()]
		});

		// Act
		const response = await test.query(QUERY, {
			uris: [
				`at://${EMPTY_DID}/${DJ_PROFILE}/self`,
				`at://did:key:z6MkhaXgBZDvotDkL5257faiztiGiC2QtKLGpbnnEGta2doK/${DJ_PROFILE}/self`,
				`at://did:plc:NOT-BASE32/${DJ_PROFILE}/self`,
				`at://did:web:gone.example.com/${DJ_PROFILE}/self`
			]
		});

		// Assert
		expect(response.body).toEqual({ records: [] });
		expect(urls()).toEqual([
			`https://plc.directory/${EMPTY_DID}`,
			`https://pds.example.com/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(EMPTY_DID)}&collection=${DJ_PROFILE}&rkey=self`,
			'https://gone.example.com/.well-known/did.json'
		]);
	});

	it("should never ask a PDS for a collection it doesn't read through for", async () => {
		// Arrange
		test.mock('happyview.http', { get: [] });

		// Act
		const response = await test.query(QUERY, {
			uris: [
				`at://${PLC_DID}/computer.localnetwork.dj.set/3lbx2kq7aaa2c`,
				`at://${PLC_DID}/computer.localnetwork.listing/3lbx2kq7aaa2c`,
				`at://${PLC_DID}/app.bsky.actor.profile/self`
			]
		});

		// Assert
		expect(response.body).toEqual({ records: [] });
		expect(urls()).toEqual([]);
	});
});

// Helpers

/** Delivers `did`'s DJ stats, the way Jetstream would; resolves to their URI. */
async function djStats(did: string, generatedAt: string): Promise<string> {
	return (await deliver(DJ_PROFILE, did, 'self', { generatedAt })).uri;
}

/** A DID document naming `pds` as the account's PDS. */
function didDocument(did: string, pds: string): Json {
	return { id: did, service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }] };
}

const ok = (body: Json): Json => ({ status: 200, body: JSON.stringify(body), headers: {} });

const missing = (): Json => ({ status: 404, body: '{"error":"RecordNotFound"}', headers: {} });

/** The URLs the test fetched. */
const urls = () => test.calls('happyview.http').map((call) => call.args[0]);
