/** The most redirects a blob read follows. A PDS that keeps its blobs elsewhere sends each read there once. */
const MAX_REDIRECTS = 3;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type BlobRead = { pds: string; did: string; cid: string; signal: AbortSignal };

/**
 * `did`'s blob `cid`, read from its PDS with `com.atproto.sync.getBlob` through `guarded`: one of the identity
 * resolver's guarded fetches, or the app's own for the root's PDS. A PDS can answer with a redirect to where it stores
 * the bytes (Bluesky's send theirs to R2), and the guarded fetches follow none, so this follows up to MAX_REDIRECTS by
 * hand, each through `guarded` again, which checks every hop's address as it connects.
 */
export async function getBlob(guarded: typeof fetch, { pds, did, cid, signal }: BlobRead): Promise<Response> {
	// Blobs come from the account's PDS until HappyView serves them.
	// ast-grep-ignore: no-direct-pds-read
	let url = new URL('/xrpc/com.atproto.sync.getBlob', pds);
	url.searchParams.set('did', did);
	url.searchParams.set('cid', cid);

	for (let hops = 0; ; hops++) {
		const response = await guarded(url, { redirect: 'manual', signal });
		const location = response.headers.get('location');

		if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
		await response.body?.cancel();

		if (hops === MAX_REDIRECTS) throw new Error(`getBlob ${cid}: more than ${MAX_REDIRECTS} redirects`);
		url = new URL(location, url);
	}
}
