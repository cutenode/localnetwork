import { describe, expect, it, test } from 'internal.test';
import { listThrough } from './pds';

const DJ_PROFILE = 'computer.localnetwork.dj.profile';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';

describe('listThrough', () => {
	it("should list the account's records from its PDS, last record key first, a page at a time", async () => {
		// Arrange
		test.mock('happyview.http', {
			get: [document(), ok({ records: records('3e', '3d', '3c'), cursor: '3c' })]
		});

		// Act
		const page = await listThrough(DID, DJ_PROFILE, 2, undefined);

		// Assert
		expect(shown(page)).toEqual({ records: records('3e', '3d'), cursor: '3d' });
		expect(urls()[1]).toBe(
			`https://pds.example.com/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(DID)}&collection=${DJ_PROFILE}&limit=3&reverse=false`
		);
	});

	it('should start after the cursor, and end without one on the last page', async () => {
		// Arrange
		test.mock('happyview.http', { get: [document(), ok({ records: records('3b', '3a') })] });

		// Act
		const page = await listThrough(DID, DJ_PROFILE, 2, '3c');

		// Assert
		expect(shown(page)).toEqual({ records: records('3b', '3a'), cursor: null });
		expect(urls()[1]).toContain('&reverse=false&cursor=3c');
	});

	it('should page on when a full PDS page of 100 says there are more', async () => {
		// Arrange
		const full = Array.from({ length: 100 }, (_, i) => `3${String(i).padStart(3, '0')}`);
		test.mock('happyview.http', { get: [document(), ok({ records: records(...full), cursor: '3099' })] });

		// Act
		const page = await listThrough(DID, DJ_PROFILE, 100, undefined);

		// Assert
		expect(shown(page)).toMatchObject({ cursor: '3099' });
	});

	it('should leave out what the PDS lists that is not a record', async () => {
		// Arrange
		test.mock('happyview.http', {
			get: [document(), ok({ records: [{ uri: 'at://nowhere', value: {} }, ...records('3a')] })]
		});

		// Act
		const page = await listThrough(DID, DJ_PROFILE, 2, undefined);

		// Assert
		expect(shown(page)).toEqual({ records: records('3a'), cursor: null });
	});

	it("should leave out a record listed under the root's, another account's or another collection's URI", async () => {
		// Arrange
		const forged = [
			`at://did:plc:d42l64gsczg6qh2vo243xv5l/${DJ_PROFILE}/3c`,
			`at://did:plc:someoneelsezzzzzzzzzzzzz/${DJ_PROFILE}/3b`,
			`at://${DID}/computer.localnetwork.dj.set/3b`
		];

		test.mock('happyview.http', {
			get: [
				document(),
				ok({ records: [...forged.map((uri) => ({ uri, cid: 'bafyreiforged', value: {} })), ...records('3a')] })
			]
		});

		// Act
		const page = await listThrough(DID, DJ_PROFILE, 4, undefined);

		// Assert
		expect(shown(page)).toEqual({ records: records('3a'), cursor: null });
	});

	it("should answer with nothing for a collection it doesn't read through for or a PDS that doesn't answer", async () => {
		// Arrange
		test.mock('happyview.http', { get: [document(), { status: 500, body: '', headers: {} }] });

		// Act
		const pages = [
			await listThrough(DID, 'computer.localnetwork.dj.set', 2, undefined),
			await listThrough('alice.example.com', DJ_PROFILE, 2, undefined),
			await listThrough(DID, DJ_PROFILE, 2, undefined)
		];

		// Assert
		expect(pages.map(shown)).toEqual([null, null, null]);
	});

	it('should miss without asking a PDS its DID document puts on a host the queries must not fetch', async () => {
		// Arrange
		const endpoints = [
			'https://10.0.0.1',
			'https://[::1]',
			'https://localhost',
			'https://pds.internal',
			'http://pds.example.com',
			'https://pds.example.com:8443',
			'https://user@pds.example.com'
		];

		const pages: Json[] = [];

		// Act
		for (const endpoint of endpoints) {
			test.mock('happyview.http', { get: [document(endpoint), ok({ records: records('3a') })] });
			pages.push(shown(await listThrough(DID, DJ_PROFILE, 2, undefined)));
		}

		// Assert
		expect(pages).toEqual(endpoints.map(() => null));
		expect(urls()).toEqual(endpoints.map(() => `https://plc.directory/${DID}`));
	});

	it('should miss without asking anything for a did:web on a host the queries must not fetch', async () => {
		// Arrange
		test.mock('happyview.http', { get: [document(), ok({ records: records('3a') })] });

		// Act
		const pages = [
			await listThrough('did:web:10.0.0.1', DJ_PROFILE, 2, undefined),
			await listThrough('did:web:localhost', DJ_PROFILE, 2, undefined),
			await listThrough('did:web:pds.local', DJ_PROFILE, 2, undefined),
			await listThrough('did:web:intranet', DJ_PROFILE, 2, undefined)
		];

		// Assert
		expect(pages.map(shown)).toEqual([null, null, null, null]);
		expect(urls()).toEqual([]);
	});
});

// Helpers

/** The account's DID document, naming its PDS at `pds`. */
const document = (pds = 'https://pds.example.com/') =>
	ok({
		id: DID,
		service: [{ id: `${DID}#atproto_pds`, type: 'AtprotoPersonalDataServer', serviceEndpoint: pds }]
	});

const ok = (body: Json): Json => ({ status: 200, body: JSON.stringify(body), headers: {} });

/** DJ stats records at `rkeys`, as a PDS lists them. */
const records = (...rkeys: string[]): Json[] =>
	rkeys.map((rkey) => ({ uri: `at://${DID}/${DJ_PROFILE}/${rkey}`, cid: `bafyrei${rkey}`, value: { rkey } }));

/** A page as JSON: its records as the PDS listed them, and its cursor or null; null for no page. */
function shown(page: Awaited<ReturnType<typeof listThrough>>): Json {
	if (!page) return null;

	// SAFETY: the records came from JSON the test gave the PDS.
	return { records: page.records as Json[], cursor: page.cursor ?? null };
}

/** The URLs the test fetched. */
const urls = () => test.calls('happyview.http').map((call) => call.args[0]);
