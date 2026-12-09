import type { JsonObject } from '@atproto/lex-json';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { recordCid } from '../atproto/repo-client';
import type { DirectoryRecord } from '../happyview/client';
import { type ProofSource, provenLinks } from './proofs';

const ADA = 'did:plc:ada';

const KEYTRACE = 'did:plc:keytrace';

// What the fake server answers, not a read.
// ast-grep-ignore: no-direct-pds-read
const KEY_AT = 'keytrace.test/xrpc/com.atproto.repo.getRecord';

const KEY = `at://${KEYTRACE}/dev.keytrace.serverPublicKey/2026`;

const INSTAGRAM = 'https://instagram.com/ada.wav';

/** What every signature Keytrace makes now covers. */
const SIGNED = ['claimUri', 'createdAt', 'did', 'identity.subject', 'type'];

type Signature = { src?: string; signedFields?: string[]; retractedAt?: string };

type Proof = {
	type: string;
	claimUri: string;
	subject: string;
	/** What the owner wrote over the record since it was signed. */
	edits?: JsonObject;
	/** Null for a signature from before Keytrace listed what one covers. */
	signedFields?: string[] | null;
	sig?: Signature;
	did?: string;
};

let keys: CryptoKeyPair;

/** Ada's proofs: in the directory's index, and in her repo as her PDS lists them now, or why it doesn't answer. */
let indexed: DirectoryRecord[];

let live: DirectoryRecord[] | Error;

/** Keytrace's server's answer to each path. */
let answers: Map<string, () => Response>;

/** Every request made to Keytrace's server, as its path, and whether it would follow a redirect. */
let asked: { url: string; redirect: RequestInit['redirect'] }[];

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

const encoded = (value: Record<string, string>) => base64url(new TextEncoder().encode(JSON.stringify(value)));

/** The record of a proof Keytrace signed for `did`, with whatever its owner changed in it since. */
async function signed({ type, claimUri, subject, edits = {}, signedFields = SIGNED, sig = {}, did = ADA }: Proof) {
	const signedAt = '2026-11-01T00:00:00.000Z';

	const values = new Map(Object.entries({ claimUri, createdAt: signedAt, did, 'identity.subject': subject, type }));

	const payload = signedFields
		? Object.fromEntries(signedFields.toSorted().map((field) => [field, values.get(field) ?? '']))
		: { did, subject, type, verifiedAt: signedAt };

	const input = `${encoded({ alg: 'ES256' })}.${encoded(payload)}`;

	const made = await crypto.subtle.sign(
		{ name: 'ECDSA', hash: 'SHA-256' },
		keys.privateKey,
		new TextEncoder().encode(input)
	);

	const attestation = `${input}.${base64url(new Uint8Array(made))}`;

	return {
		$type: 'dev.keytrace.claim',
		type,
		claimUri,
		identity: { subject },
		sigs: [{ kid: 'attest:2026', src: KEY, signedAt, attestation, ...(signedFields && { signedFields }), ...sig }],
		createdAt: signedAt,
		...edits
	};
}

/** `value` at `uri`, with its CID. */
const at = async (uri: string, value: JsonObject): Promise<DirectoryRecord> => ({
	uri,
	cid: await recordCid(value),
	value
});

/** Puts `records` in Ada's repo, where her PDS and the directory both have them. */
const publish = async (records: JsonObject[]) => {
	live = await Promise.all(records.map((record, i) => at(`at://${ADA}/dev.keytrace.claim/3k${i}`, record)));
	indexed = live;
};

const source: ProofSource = {
	repos: {
		listProofs: async () => {
			if (live instanceof Error) throw live;

			return live;
		},
		listRecords: async () => ({ records: indexed })
	},
	identity: {
		resolve: async (did: string) => ({
			did,
			handle: null,
			pds: 'https://keytrace.test',
			signingKey: 'did:key:test',
			kemKey: null
		}),
		resolveHandle: async (handle: string) => (handle === 'keytrace.dev' ? KEYTRACE : null),
		serviceApiFetch: async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(input instanceof Request ? input.url : input);
			asked.push({ url: `${url.host}${url.pathname}`, redirect: init?.redirect });

			return answers.get(`${url.host}${url.pathname}`)?.() ?? new Response(null, { status: 404 });
		}
	}
};

/** The links of `links` proven by what's in Ada's repo now, for a decision that rests on it. */
const proven = async (...links: string[]) => provenLinks(source, ADA, links, { strict: true });

/** The links of `links` proven by what the directory has, for a badge. */
const shown = async (...links: string[]) => provenLinks(source, ADA, links, { strict: false });

beforeAll(async () => {
	keys = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
});

beforeEach(async () => {
	const publicJwk = JSON.stringify(await crypto.subtle.exportKey('jwk', keys.publicKey));
	asked = [];
	indexed = [];
	live = [];
	answers = new Map([[KEY_AT, () => Response.json({ uri: KEY, cid: 'c', value: { publicJwk } })]]);
});

const instagram: Proof = { type: 'instagram', claimUri: INSTAGRAM, subject: 'ada.wav' };

describe('what a proof is of', () => {
	it("takes an account's page, however the link is written, and no one else's", async () => {
		await publish([await signed(instagram)]);

		const links = ['https://www.instagram.com/Ada.wav/', INSTAGRAM, 'https://instagram.com/someone'];

		expect(await proven(...links)).toEqual(links.slice(0, 2));
	});

	it("takes each service's own addresses for an account, and no other service's", async () => {
		// Signed at a post of theirs, so only the account's own pages match.
		await publish([
			await signed({ type: 'twitter', claimUri: 'https://x.com/ada/status/1', subject: 'ada' }),
			await signed({ type: 'reddit', claimUri: 'https://reddit.com/r/dj/comments/1', subject: 'ada' }),
			await signed({ type: 'bsky', claimUri: 'https://bsky.app/profile/ada.test/post/1', subject: 'ada.test' })
		]);

		const pages = [
			'https://twitter.com/ada',
			'https://x.com/ada',
			'https://www.reddit.com/user/ada',
			'https://reddit.com/u/ada',
			'https://bsky.app/profile/ada.test'
		];

		expect(await proven(...pages, 'https://reddit.com/ada', 'https://bsky.app/ada.test')).toEqual(pages);
	});

	it('takes the page a signature names, with its query', async () => {
		const claimUri = 'https://news.ycombinator.com/user?id=ada';
		await publish([await signed({ type: 'hackernews', claimUri, subject: 'ada' })]);

		expect(await proven(claimUri, 'https://news.ycombinator.com/user?id=bo')).toEqual([claimUri]);
	});

	it('takes a domain for the site at its root, not for a page under it or for its other hosts', async () => {
		await publish([await signed({ type: 'dns', claimUri: 'dns:ada.example', subject: 'ada.example' })]);

		expect(
			await proven(
				'https://ada.example/',
				'https://www.ada.example',
				'https://ada.example/someone',
				'https://shop.ada.example/'
			)
		).toEqual(['https://ada.example/', 'https://www.ada.example']);
	});
});

describe('what no signature covers', () => {
	it('counts for nothing: a profile page someone wrote into a real proof of theirs', async () => {
		const identity = { subject: 'someone', profileUrl: INSTAGRAM };
		await publish([
			await signed({
				type: 'instagram',
				claimUri: 'https://instagram.com/someone',
				subject: 'someone',
				edits: { identity }
			})
		]);

		expect(await proven(INSTAGRAM)).toEqual([]);
	});

	it('counts for nothing: the address of an old proof, which its signature leaves out', async () => {
		await publish([
			await signed({
				type: 'github',
				claimUri: 'https://gist.github.com/ada/1',
				subject: 'ada',
				signedFields: null,
				edits: { claimUri: INSTAGRAM }
			})
		]);

		expect(await proven(INSTAGRAM)).toEqual([]);
		expect(await proven('https://github.com/ada')).toEqual(['https://github.com/ada']);
	});

	it('counts for nothing: a domain its address names, when what was proven is an account', async () => {
		await publish([await signed({ type: 'github', claimUri: 'dns:ada.example', subject: 'ada.example' })]);

		expect(await proven('https://ada.example/')).toEqual([]);
	});

	it("refuses a signature that doesn't cover who it's about", async () => {
		await publish([await signed({ ...instagram, signedFields: ['claimUri', 'identity.subject', 'type'] })]);

		expect(await proven(INSTAGRAM)).toEqual([]);
	});
});

describe('whose proof it is', () => {
	it("refuses one signed for someone else, changed since, or in another account's repo", async () => {
		await publish([
			await signed({ ...instagram, did: 'did:plc:bo' }),
			await signed({ ...instagram, subject: 'bo', edits: { identity: { subject: 'ada.wav' } } })
		]);
		expect(await proven(INSTAGRAM)).toEqual([]);

		live = [await at('at://did:plc:bo/dev.keytrace.claim/3k0', await signed(instagram))];
		expect(await proven(INSTAGRAM)).toEqual([]);
	});

	it("refuses one whose key isn't one of Keytrace's", async () => {
		await publish([
			await signed({ ...instagram, sig: { src: `at://${ADA}/dev.keytrace.serverPublicKey/2026` } }),
			await signed({ ...instagram, sig: { src: `at://${KEYTRACE}/app.bsky.feed.post/2026` } }),
			await signed({ ...instagram, sig: { src: 'not an address' } })
		]);

		expect(await proven(INSTAGRAM)).toEqual([]);
	});

	it('refuses one taken back, by its owner or in any of its signatures', async () => {
		const retractedAt = '2026-11-02T00:00:00.000Z';
		await publish([
			await signed({ ...instagram, edits: { retractedAt } }),
			await signed({ ...instagram, edits: { status: 'retracted' } }),
			await signed({ ...instagram, sig: { retractedAt } })
		]);

		expect(await proven(INSTAGRAM)).toEqual([]);
	});
});

describe('reading them', () => {
	it("asks Keytrace's server for its key and nothing else, and follows no redirect", async () => {
		await publish([await signed(instagram)]);

		expect(await proven(INSTAGRAM)).toEqual([INSTAGRAM]);
		expect(await shown(INSTAGRAM)).toEqual([INSTAGRAM]);
		expect(asked).toEqual([
			{ url: KEY_AT, redirect: 'error' },
			{ url: KEY_AT, redirect: 'error' }
		]);
	});

	it('checks ten at most, and none that could not be of a link', async () => {
		await publish(await Promise.all(Array.from({ length: 12 }, () => signed(instagram))));
		await proven(INSTAGRAM);
		expect(asked).toHaveLength(10);

		asked = [];
		expect(await proven('https://github.com/ada')).toEqual([]);
		expect(await proven('not a link')).toEqual([]);
		expect(asked).toEqual([]);
	});

	it("doesn't let a proof its owner deleted decide anything while the directory still has it", async () => {
		await publish([await signed(instagram)]);
		live = [];

		expect(await proven(INSTAGRAM)).toEqual([]);
		expect(await shown(INSTAGRAM)).toEqual([INSTAGRAM]);
	});

	it("doesn't let a proof its owner took back decide anything while the directory has it from before", async () => {
		await publish([await signed(instagram)]);
		const retracted = await signed({ ...instagram, edits: { retractedAt: '2026-11-02T00:00:00.000Z' } });
		live = [await at(`at://${ADA}/dev.keytrace.claim/3k0`, retracted)];

		expect(await proven(INSTAGRAM)).toEqual([]);
	});

	it("counts nothing whose record isn't the one its CID is of, in the repo or the directory", async () => {
		await publish([await signed(instagram)]);
		const [{ uri, value }] = indexed;
		live = [{ uri, value, cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm' }];
		indexed = live;

		expect(await proven(INSTAGRAM)).toEqual([]);
		expect(await shown(INSTAGRAM)).toEqual([]);
	});

	it('counts nothing whose record has no CID, like one holding a fraction, which no repo can store', async () => {
		const value = await signed({ ...instagram, edits: { weight: 0.5 } });
		live = [
			{
				uri: `at://${ADA}/dev.keytrace.claim/3k0`,
				value,
				cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'
			}
		];
		indexed = live;

		expect(await proven(INSTAGRAM)).toEqual([]);
		expect(await shown(INSTAGRAM)).toEqual([]);
	});

	it('finds none in a repo that has none, and leaves out records that are not proofs', async () => {
		expect(await proven(INSTAGRAM)).toEqual([]);

		await publish([{ $type: 'dev.keytrace.claim' }, {}]);
		expect(await proven(INSTAGRAM)).toEqual([]);
	});

	it("fails a decision when the account's server or Keytrace's key can't be read, rather than finding none", async () => {
		live = new Error('the PDS is down');
		await expect(proven(INSTAGRAM)).rejects.toThrow('the PDS is down');

		await publish([await signed(instagram)]);
		answers.set(KEY_AT, () => new Response(null, { status: 503 }));
		await expect(proven(INSTAGRAM)).rejects.toThrow("could not read a proof's signing key");
		expect(await shown(INSTAGRAM)).toEqual([]);
	});

	it("fails a decision when Keytrace's account can't be found, and shows nothing", async () => {
		await publish([await signed(instagram)]);
		const gone = { ...source, identity: { ...source.identity, resolveHandle: async () => null } };

		await expect(provenLinks(gone, ADA, [INSTAGRAM], { strict: true })).rejects.toThrow(
			'could not resolve keytrace.dev'
		);
		expect(await provenLinks(gone, ADA, [INSTAGRAM], { strict: false })).toEqual([]);
	});
});
