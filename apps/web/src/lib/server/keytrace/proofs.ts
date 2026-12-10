import { type ClaimVerificationResult, getPrimarySig, verifyClaim } from '@keytrace/claims';
import { z } from 'zod';
import { KEYTRACE_CLAIM } from '#lib/nsid.ts';
import { isWebUrl } from '#lib/web-url.ts';
import type { IdentityResolver } from '../atproto/identity';
import { recordCid } from '../atproto/repo-client';
import { parsePublicRecordUri } from '../atproto/spaces';
import type { DirectoryRecord } from '../happyview/client';
import type { IndexedRepo } from '../happyview/indexed';

/** The account whose keys sign proofs, the only one `@keytrace/claims` trusts by default. */
const SIGNER = 'keytrace.dev';

/** Where Keytrace keeps its keys. Nothing else in its repo counts as one. */
const KEY_COLLECTIONS = new Set(['dev.keytrace.key', 'dev.keytrace.serverPublicKey']);

const TIMEOUT_MS = 5_000;

/** The most proofs checked at once, since each can name a key of its own for Keytrace's server to find. */
const MAX_CHECKS = 10;

const signature = z.object({
	kid: z.string(),
	src: z.string(),
	signedAt: z.string(),
	attestation: z.string(),
	signedFields: z.array(z.string()).optional(),
	retractedAt: z.string().optional()
});

const claimRecord = z.object({
	$type: z.literal(KEYTRACE_CLAIM),
	type: z.string(),
	claimUri: z.string(),
	identity: z.object({ subject: z.string(), account: z.string().optional() }),
	sig: signature.optional(),
	sigs: z.array(signature).optional(),
	createdAt: z.string(),
	status: z.string().optional(),
	retractedAt: z.string().optional()
});

const keyRecord = z.object({ value: z.object({ publicJwk: z.string() }) });

/** A `dev.keytrace.claim` record: someone's proof that they control an account or a site. */
export type Claim = z.infer<typeof claimRecord>;

/** A proof where it was found, in the repo of who published it. */
export type OwnClaim = { did: string; uri: string; rkey: string; claim: Claim };

/** Keytrace's account and where its repo is. */
export type Signer = { did: string; pds: string };

/** What reading proofs needs: the directory for the proofs, and Keytrace's own server for the keys that sign them. */
export type ProofSource = {
	repos: Pick<IndexedRepo, 'listProofs' | 'listRecords'>;
	identity: Pick<IdentityResolver, 'resolve' | 'resolveHandle' | 'serviceApiFetch'>;
};

/**
 * How proofs are read. `strict` is for a decision that rests on one: the account's own PDS answers through the directory,
 * so one taken back doesn't count, and a server that doesn't answer fails. Otherwise the directory's index answers, and
 * what can't be read counts as no proof.
 */
export type ProofOptions = { strict: boolean };

/** Where an account's page is, on the services whose address is made from its name. They all ignore case. */
const ACCOUNT_PAGES = new Map<string, (name: string) => string[]>([
	['github', (name) => [`github.com/${name}`]],
	['instagram', (name) => [`instagram.com/${name}`]],
	['twitter', (name) => [`twitter.com/${name}`, `x.com/${name}`]],
	['reddit', (name) => [`reddit.com/user/${name}`, `reddit.com/u/${name}`]],
	['bsky', (name) => [`bsky.app/profile/${name}`]]
]);

/** `url`'s host and path, without `www.` or a trailing slash. */
const address = (url: URL) => `${url.host.replace(/^www\./, '')}${url.pathname.replace(/\/+$/, '')}`;

/**
 * The parts of `claim` its signature covers. Everything else in the record, its `identity.profileUrl` for one, is
 * whatever its owner last wrote there. A signature that lists none is from before Keytrace did, and the package
 * rebuilds those three.
 */
function signedFields(claim: Claim): string[] {
	const fields = getPrimarySig(claim)?.signedFields ?? [];

	return fields.includes('identity.subject') ? fields : ['did', 'type', 'identity.subject'];
}

/** Whether `claim` is worth checking: not taken back, and signed by a key of Keytrace's over who it's about. */
function mayCount(claim: Claim): boolean {
	const signed = signedFields(claim);
	const key = parsePublicRecordUri(getPrimarySig(claim)?.src ?? '');
	// Its own word only ever counts against it.
	const isTakenBack = !!claim.retractedAt || ['failed', 'retracted'].includes(claim.status ?? '');
	const isSignatureTakenBack = [claim.sig, ...(claim.sigs ?? [])].some((sig) => sig?.retractedAt);

	return (
		!isTakenBack &&
		!isSignatureTakenBack &&
		!!key &&
		KEY_COLLECTIONS.has(key.collection) &&
		['did', 'type', 'identity.subject'].every((field) => signed.includes(field))
	);
}

/** Whether `claim`, going only by what's signed, is of `url`. Only a check (checkClaim) says the signature holds. */
export function isOf(claim: Claim, url: URL): boolean {
	const subject = claim.identity.subject.toLowerCase();

	// A domain proves the site at its root. What's below can be someone else's.
	if (claim.type === 'dns')
		return [subject, `www.${subject}`].includes(url.host) && url.pathname === '/' && url.search === '';

	const pages = ACCOUNT_PAGES.get(claim.type)?.(subject) ?? [];

	if (pages.includes(address(url).toLowerCase())) return true;

	if (!signedFields(claim).includes('claimUri') || !isWebUrl(claim.claimUri)) return false;
	const claimed = new URL(claim.claimUri);

	return address(claimed) === address(url) && claimed.search === url.search;
}

/** Whether `cid` is of the record `value`: what its owner wrote beside what's signed, like taking it back, is theirs. */
const isWhole = async ({ cid, value }: DirectoryRecord) => (await recordCid(value).catch(() => undefined)) === cid;

/** The proofs in `did`'s own repo that may count: its first 100. */
export async function claimsOf({ repos }: ProofSource, did: string, { strict }: ProofOptions): Promise<OwnClaim[]> {
	const records = strict
		? await repos.listProofs(did)
		: (await repos.listRecords(did, KEYTRACE_CLAIM, { limit: 100 })).records;

	const own = `at://${did}/${KEYTRACE_CLAIM}/`;

	const claims = records.flatMap((record) => {
		const claim = claimRecord.safeParse(record.value).data;
		const { uri } = record;

		return claim && uri.startsWith(own) && mayCount(claim)
			? [{ record, own: { did, uri, rkey: uri.slice(own.length), claim } }]
			: [];
	});

	const whole = await Promise.all(claims.map(({ record }) => isWhole(record)));

	return claims.flatMap((claim, index) => (whole[index] ? [claim.own] : []));
}

/** Keytrace's account, whose keys sign proofs. */
export async function keytraceSigner({ identity }: ProofSource): Promise<Signer> {
	const did = await identity.resolveHandle(SIGNER);

	if (!did) throw new Error(`could not resolve ${SIGNER}`);

	return { did, pds: (await identity.resolve(did)).pds };
}

/** A key of Keytrace's, as its PDS answers with it. */
export type SignerKey = z.infer<typeof keyRecord>;

/** Reads the key of Keytrace's at `url`, on a server someone else chose. */
export async function readKey({ identity }: ProofSource, url: URL): Promise<SignerKey> {
	const response = await identity.serviceApiFetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });

	if (!response.ok) throw new Error(`${url.host}: HTTP ${response.status}`);

	return keyRecord.parse(await response.json());
}

/** Checks `claim`'s signature against the key of `signer`'s it names, which `keys` reads. */
export async function checkClaim(
	signer: Signer,
	claim: OwnClaim,
	keys: (url: URL) => Promise<SignerKey>
): Promise<ClaimVerificationResult> {
	return verifyClaim(claim, {
		trustedDids: new Set([signer.did]),
		timeout: TIMEOUT_MS,
		// The package asks where Keytrace's repo is, which is known already, then for a key in it.
		fetch: async (input) => {
			const url = new URL(new Request(input).url);

			return Response.json(
				url.pathname.startsWith('/xrpc/')
					? await keys(url)
					: {
							id: signer.did,
							service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: signer.pds }]
						}
			);
		}
	});
}

/**
 * The links of `links` that a Keytrace proof in `did`'s repo is of, each checked now, in the order given. `strict` fails
 * when a server it has to ask doesn't answer, so a proof that couldn't be checked isn't taken for none.
 */
export async function provenLinks(
	source: ProofSource,
	did: string,
	links: string[],
	options: ProofOptions
): Promise<string[]> {
	try {
		return await checkedLinks(source, did, links, options);
	} catch (cause) {
		if (options.strict) throw cause;

		return [];
	}
}

async function checkedLinks(source: ProofSource, did: string, links: string[], options: ProofOptions) {
	const pages = links.flatMap((link) => (isWebUrl(link) ? [{ link, url: new URL(link) }] : []));

	if (pages.length === 0) return [];

	const claims = (await claimsOf(source, did, options)).filter(({ claim }) =>
		pages.some(({ url }) => isOf(claim, url))
	);

	if (claims.length === 0) return [];
	const signer = await keytraceSigner(source);

	const results = await Promise.all(
		claims.slice(0, MAX_CHECKS).map(async (claim) => ({
			...(await checkClaim(signer, claim, (url) => readKey(source, url))),
			claim: claim.claim
		}))
	);

	const proven = results.filter(({ verified }) => verified);
	const shown = pages.filter(({ url }) => proven.some(({ claim }) => isOf(claim, url)));

	if (shown.length === 0 && results.some(({ failureKind }) => failureKind === 'transient'))
		throw new Error("could not read a proof's signing key");

	return shown.map(({ link }) => link);
}
