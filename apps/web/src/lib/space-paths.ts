/** The kinds of space with a public page, which its key addresses. */
type SpacePageKind = 'act' | 'party' | 'venue';

/**
 * `input` as an address part: lowercase letters and numbers from any script, with dashes between words, at most 48
 * characters. Latin letters lose their accents, as people type them in addresses, while other scripts keep their marks,
 * since there they make a different letter. Empty when nothing's left.
 */
export function nameSlug(input: string): string {
	const words = input
		.normalize('NFKD')
		.replace(/(\p{Script=Latin})[\u0300-\u036f]+/gu, '$1')
		.normalize('NFC')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
		.replace(/^-+|-+$/g, '');

	// Counted in characters, so a cut never splits one in two.
	return Array.from(words).slice(0, 48).join('').replace(/-+$/g, '');
}

/**
 * `path` with `name` after it, only there to read, percent-encoded as a request's path arrives so the pages that send
 * any other name on can compare the two. A name with nothing to keep leaves `path` alone, and so does one that reads
 * `new`, since `/party/<key>/new` is where a party's next event is made.
 */
function named(path: string, name: string): string {
	const slug = nameSlug(name);

	return slug && slug !== 'new' ? `${path}/${encodeURIComponent(slug)}` : path;
}

/**
 * An act's, party's or venue's page: `/<kind>/<key>/<name>`. Names repeat, so the key is what finds it and the name
 * is only there to read (ADR 0016).
 */
export function spacePagePath(kind: SpacePageKind, key: string, name: string): string {
	return named(`/${kind}/${key}`, name);
}

/** An event's page, under its party's: `/party/<key>/<event>/<name>`, where the event's record key finds it. */
export function eventPagePath(partyKey: string, rkey: string, name: string): string {
	return named(`/party/${partyKey}/${rkey}`, name);
}

/**
 * One of an event's pictures, `/party/<key>/<event>/image/<cid>`, served through the event, so `token` (a private
 * event's link token, when the page was opened with it) has to come along.
 */
export function eventImagePath(partyKey: string, rkey: string, cid: string, token: string | null): string {
	return `/party/${partyKey}/${rkey}/image/${cid}${token ? `?t=${encodeURIComponent(token)}` : ''}`;
}

/** A DJ's page from before they had a profile: `/dj/<key>/<name>`, where their unclaimed record's key finds them. */
export function unclaimedDjPath(rkey: string, name: string): string {
	return named(`/dj/${rkey}`, name);
}

/** Where someone claims an unclaimed DJ, in the dashboard, so signing in comes first. */
export const unclaimedDjClaimPath = (rkey: string) => `/dashboard/claim/dj/${rkey}`;
