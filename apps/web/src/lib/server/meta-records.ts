import { AtUri, isValidAtUri, isValidDid } from '@atproto/syntax';
import { isListedRole } from '#lib/capabilities.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { ProfileView, SpacePerson } from '#lib/types.ts';

/**
 * The records behind a page, for its at-tags. Canonical is the record whose deletion takes the page down, alternate a
 * record it shows but outlives, and author a person who put themselves on it.
 */
export type PageRecords = { canonical: string[]; alternate: string[]; author: string[] };

/** `value` as a double-quoted attribute can hold it. */
const attribute = (value: string) =>
	value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * A page's records as at-tags (tangled.org/chrisshank.com/at-tags), one `<meta name="at:…">` per record, for the server
 * hook to write into its head. Every value is escaped, though byDid only lets through URIs that parse.
 */
export const recordTags = (records: PageRecords) =>
	(['canonical', 'alternate', 'author'] as const)
		.flatMap((name) => records[name].map((uri) => `<meta name="at:${name}" content="${attribute(uri)}" />`))
		.join('');

/** Only addresses that name their repo by DID, since a handle can move to another account; each once. */
export const byDid = (uris: (string | undefined)[]) => [
	...new Set(uris.filter((uri): uri is string => isValidAtUri(uri) && isValidDid(new AtUri(uri).host)))
];

/** A DJ's set's page's records: the set, which they wrote. */
export const setRecords = (uri: string, did: string): PageRecords => ({
	canonical: byDid([uri]),
	alternate: [],
	author: byDid([`at://${did}`])
});

/** A person's profile page's records: their profile record, which they wrote, when they have one. */
export const profileRecords = (profile: Pick<ProfileView, 'did'> | null): PageRecords => ({
	canonical: profile ? byDid([`at://${profile.did}/${COLLECTION.profile}/self`]) : [],
	alternate: [],
	author: profile ? byDid([`at://${profile.did}`]) : []
});

/** How someone comes to be in a space of their own doing: starting it, taking an invite or a link, or asking to join. */
const JOINED_THEMSELVES = new Set(['created', 'invite', 'link', 'request']);

/**
 * An event page's records. The calendar copy the root writes for a listed event (`copy`) is an alternate, never
 * canonical, since making the event private deletes the copy while the page stays. The authors are the party's
 * people who show to everyone and joined it themselves, never anyone staff added.
 */
export const eventRecords = (
	copy: string | undefined,
	people: Pick<SpacePerson, 'did' | 'role' | 'hidden' | 'via'>[]
): PageRecords => ({
	canonical: [],
	alternate: byDid([copy]),
	author: byDid(
		people.flatMap((person) =>
			isListedRole('party', person.role) && !person.hidden && JOINED_THEMSELVES.has(person.via)
				? [`at://${person.did}`]
				: []
		)
	)
});
