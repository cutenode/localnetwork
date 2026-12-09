import { describe, expect, it, test } from 'internal.test';

const QUERY = 'computer.localnetwork.directory.listProofs';

const CLAIM = 'dev.keytrace.claim';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';

describe(QUERY, () => {
	it("should answer with the account's proofs as its PDS lists them now", async () => {
		// Arrange
		const uri = `at://${DID}/${CLAIM}/3k1`;
		test.mock('happyview.http', { get: [document(), ok({ records: [{ uri, cid: 'bafyreilive', value: { a: 1 } }] })] });

		// Act
		const response = await test.query(QUERY, { actor: DID });

		// Assert
		expect(response.body).toEqual({ records: [{ uri, cid: 'bafyreilive', value: { a: 1 } }] });
		expect(urls()).toEqual([
			`https://plc.directory/${DID}`,
			`https://pds.example.com/xrpc/com.atproto.repo.listRecords?repo=${encodeURIComponent(DID)}&collection=${CLAIM}&limit=100&reverse=false`
		]);
	});

	it('should fail when the PDS does not answer, or the account has none', async () => {
		for (const get of [
			[document(), { status: 503, body: '', headers: {} }],
			[document(), ok({ error: 'RepoNotFound' })],
			[{ status: 404, body: '', headers: {} }]
		]) {
			// Arrange
			test.mock('happyview.http', { get });

			// Act
			const response = await test.query(QUERY, { actor: DID });

			// Assert
			expect(response.status).toBe(500);
		}
	});
});

// Helpers

/** The account's DID document, naming its PDS. */
const document = (): Json =>
	ok({
		id: DID,
		service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: 'https://pds.example.com' }]
	});

const ok = (body: Json): Json => ({ status: 200, body: JSON.stringify(body), headers: {} });

/** The URLs the test fetched. */
const urls = () => test.calls('happyview.http').map((call) => call.args[0]);
