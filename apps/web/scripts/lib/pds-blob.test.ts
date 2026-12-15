import { afterEach, expect, it, vi } from 'vitest';
import { pdsBlob } from './pds-blob.ts';

afterEach(() => vi.unstubAllGlobals());

it("gives a blob's bytes as they're stored, JSON too, and fails when it isn't there", async () => {
	const asked: string[] = [];

	vi.stubGlobal('fetch', async (input: URL) => {
		asked.push(String(input));

		return asked.length === 1
			? new Response('{ "tracks": [] }', { headers: { 'content-type': 'application/json' } })
			: new Response(null, { status: 400 });
	});

	expect(Buffer.from(await pdsBlob('https://pds.test', 'did:plc:root', 'bafy')).toString()).toBe('{ "tracks": [] }');
	expect(asked).toEqual(['https://pds.test/xrpc/com.atproto.sync.getBlob?did=did%3Aplc%3Aroot&cid=bafy']);
	await expect(pdsBlob('https://pds.test', 'did:plc:root', 'bafy')).rejects.toThrow(
		"couldn't read blob bafy: HTTP 400"
	);
});
