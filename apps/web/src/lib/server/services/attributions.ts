import type { localnetwork } from '#lib/lexicons/computer.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { LexiconRead, Viewer } from '#lib/types.ts';
import { validateRecord } from '../atproto/lexicons';
import type { RecordRef } from '../atproto/repo-client';
import type { Core } from '../core';
import { nowIso } from '../db';

/** A record written, changed or deleted for an identity, and who did it and how it went out. */
export type AttributionWrite = LexiconRead<
	{
		record: string;
		cid?: string;
		action: 'create' | 'update' | 'delete';
		via: 'root' | 'linkedRepo' | 'self';
		author: string;
		staff?: boolean;
		hidden?: boolean;
	},
	localnetwork.attribution.Write
>;

/** The `author`, `staff` and `hidden` of an attribution by `actor`: hidden when `person` is, staff when acting as staff. */
export const authorOf = (
	actor: Pick<Viewer, 'did'>,
	person: { hidden: boolean } | null | undefined,
	asStaff: boolean
) => ({
	author: actor.did,
	...(asStaff && { staff: true }),
	...(person?.hidden && { hidden: true })
});

/**
 * Who did what for a party or venue (performers decision on attribution, "records don't move when an identity
 * links"): one `computer.localnetwork.attribution` record per write made for the identity, whichever way it went out,
 * written by the root into the identity's space, stamped now, and never moved or rewritten. Callers record one after
 * the write it describes succeeds; a failed attribution throws, so the caller decides whether the write stands without
 * it. Nothing reads them back yet.
 *
 * `spaceUri` is the identity's space (the party's or the venue's), and `identityUri` what names the identity there:
 * that space's URI.
 */
export async function recordAttribution(
	core: Pick<Core, 'root' | 'logger'>,
	spaceUri: string,
	identityUri: string,
	write: AttributionWrite
): Promise<RecordRef> {
	const record = validateRecord(COLLECTION.attribution, {
		identity: identityUri,
		entry: { $type: `${COLLECTION.attribution}#write`, ...write },
		createdAt: nowIso()
	});

	const root = await core.root();
	const ref = await root.createSpaceRecord({ space: spaceUri, collection: COLLECTION.attribution, record });
	core.logger.info('recorded an attribution', { space: spaceUri, identity: identityUri, uri: ref.uri });

	return ref;
}
