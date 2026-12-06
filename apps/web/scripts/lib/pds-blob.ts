/**
 * The bytes of the blob `cid` in `did`'s repo on `pds`. Not through the API client, which hands back a JSON blob, like a
 * mix's tracklist, parsed instead of as it's stored.
 */
export async function pdsBlob(pds: string, did: string, cid: string): Promise<Uint8Array> {
	const url = new URL('/xrpc/com.atproto.sync.getBlob', pds);
	url.search = String(new URLSearchParams({ did, cid }));
	const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });

	if (!response.ok) throw new Error(`couldn't read blob ${cid}: HTTP ${response.status}`);

	return new Uint8Array(await response.arrayBuffer());
}
