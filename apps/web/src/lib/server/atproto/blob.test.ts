import { describe, expect, it, onTestFinished } from 'vitest';
import { silentLogger } from '../logger';
import { rebindToLoopback } from '../testing/rebind';
import { getBlob } from './blob';
import { IdentityResolver } from './identity';

const read = { pds: 'https://pds.test', did: 'did:plc:mara', cid: 'bafkreiblob', signal: AbortSignal.timeout(5_000) };

const BYTES = new Uint8Array([1, 2, 3]);

/** A fetch that answers `answer` for each request, keeping the URLs and redirect modes it was asked with. */
function recording(answer: (url: URL) => Response) {
	const requests: { url: string; redirect: RequestRedirect | undefined }[] = [];

	const fetch: typeof globalThis.fetch = async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : input);
		requests.push({ url: url.href, redirect: init?.redirect });

		return answer(url);
	};

	return { fetch, requests };
}

const redirect = (location: string, status = 307) => new Response(null, { status, headers: { location } });

describe('getBlob', () => {
	it('reads the blob from the PDS', async () => {
		const pds = recording(() => new Response(BYTES));
		const response = await getBlob(pds.fetch, read);

		expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
		const [asked] = pds.requests;
		expect(pds.requests).toHaveLength(1);
		expect(asked.redirect).toBe('manual');
		expect(Object.fromEntries(new URL(asked.url).searchParams)).toEqual({ did: read.did, cid: read.cid });
		// Checks getBlob's own read, which blob.ts's own ast-grep-ignore allows.
		// ast-grep-ignore: no-direct-pds-read
		expect(new URL(asked.url).href.split('?')[0]).toBe('https://pds.test/xrpc/com.atproto.sync.getBlob');
	});

	it('follows a PDS to where it stores its blobs, through the same fetch, as Bluesky sends them to R2', async () => {
		const pds = recording((url) => {
			if (url.host === 'pds.test') return redirect('https://storage.test/blocks/bafkreiblob?signature=s');

			if (url.pathname === '/blocks/bafkreiblob') return redirect('/objects/bafkreiblob', 302);

			return new Response(BYTES, { headers: { 'content-type': 'image/jpeg' } });
		});

		const response = await getBlob(pds.fetch, read);

		expect(response.headers.get('content-type')).toBe('image/jpeg');
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(BYTES);
		expect(pds.requests.slice(1)).toEqual([
			{ url: 'https://storage.test/blocks/bafkreiblob?signature=s', redirect: 'manual' },
			{ url: 'https://storage.test/objects/bafkreiblob', redirect: 'manual' }
		]);
	});

	it('gives up after three redirects', async () => {
		let hop = 0;
		const pds = recording(() => redirect(`https://storage.test/${++hop}`));

		await expect(getBlob(pds.fetch, read)).rejects.toThrow('getBlob bafkreiblob: more than 3 redirects');
		expect(pds.requests).toHaveLength(4);
	});

	it("answers a redirect that names no place as the PDS's answer", async () => {
		const pds = recording(() => new Response(null, { status: 302 }));

		expect((await getBlob(pds.fetch, read)).status).toBe(302);
		expect(pds.requests).toHaveLength(1);
	});

	/**
	 * The identity resolver, private addresses refused, behind a PDS at https://pds.test that sends every blob to
	 * `location`. Every other request goes out through the real fetch with the guard's dispatcher, which a stand-in never
	 * uses, so the guard sees each hop.
	 */
	const strictBehind = (location: string) =>
		new IdentityResolver({
			plcUrl: 'https://plc.test',
			allowPrivateNetwork: false,
			logger: silentLogger,
			fetch: async (input, init) =>
				new URL(input instanceof Request ? input.url : input).host === 'pds.test'
					? redirect(location)
					: globalThis.fetch(input, init)
		});

	/** Why reading the blob through `guarded` failed: its error's cause, as fetch reports a refused connection. */
	const refusal = (guarded: typeof fetch) =>
		getBlob(guarded, read).then(
			() => 'fetched',
			(error: Error) => (error.cause instanceof Error ? error.cause.message : error.message)
		);

	it.each(['fetch', 'serviceFetch', 'serviceApiFetch'] as const)(
		"%s won't follow a PDS to a private or loopback address",
		async (name) => {
			for (const location of ['https://127.0.0.1/blob', 'https://169.254.169.254/latest', 'https://[::1]/blob']) {
				expect(await refusal(strictBehind(location)[name])).toMatch(/: Hostname is a non-unicast address$/);
			}

			expect(await refusal(strictBehind('http://storage.test/blob')[name])).toBe('Forbidden protocol "http:"');
		}
	);

	it('never connects where a PDS sends a blob when that name resolves to a private address', async () => {
		const host = 'blobs.rebind.localnetwork.computer';
		const loopback = await rebindToLoopback([host]);
		onTestFinished(() => loopback.close());

		const identity = strictBehind(`https://${host}:${loopback.port}/blob`);

		await expect(getBlob(identity.serviceFetch, read)).rejects.toThrow('fetch failed');
		expect(loopback.connections()).toBe(0);
	});
});
