import { sql } from 'kysely';
import type { Core } from './core';

/** The page a root-held avatar is on: the party's space, and whether everyone can see that page. */
export type AvatarPage = { kind: 'party'; space: string; isPublic: boolean };

const PARTY_AVATAR = sql<string>`json_extract(record, '$.basics.avatar.ref."$link"')`;

/**
 * The party pages showing the root's blob `cid` as their avatar, public ones first; several when the same picture was
 * uploaded for each. A page record lives in its space, so until a public record (its listing) holds the blob too, the
 * PDS serves it only through the space. A party's page is public once it's published.
 */
export async function avatarPages(db: Core['db'], cid: string): Promise<AvatarPage[]> {
	const parties = await db
		.selectFrom('party')
		.select(['spaceUri', 'publishedAt'])
		.where(PARTY_AVATAR, '=', cid)
		.execute();

	const pages = parties.map((party): AvatarPage => ({
		kind: 'party',
		space: party.spaceUri,
		isPublic: party.publishedAt !== null
	}));

	return pages.toSorted((a, b) => Number(b.isPublic) - Number(a.isPublic));
}
