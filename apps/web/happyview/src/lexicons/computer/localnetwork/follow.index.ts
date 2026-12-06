// Runs before HappyView stores a computer.localnetwork.follow event: follows of a profile the directory keeps, or of one
// of the root's listed parties, with just the subject and when. Only listed parties can be followed, and venues can't.
//
// Jetstream sends every account's follows. An account following its own profile is left out, so it can't count itself.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.follow';
import db from 'happyview.db';
import { LISTING, PROFILE, profileUri, uriParts } from '../../../lib/directory';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, isObject, isString, recordOf } from '../../../lib/records';

/** The listing kind anyone can follow. */
const FOLLOWED = 'party';

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, async () => {
		if (input.action === 'delete') return true;
		const { subject, createdAt } = recordOf(input);

		if (!(isString(subject) && isString(createdAt))) return null;

		if (subject === profileUri(input.did)) return null;
		const [owner, collection] = uriParts(subject) ?? [];
		const isRootListing = collection === LISTING && owner === rootDid(ctx.env);

		if (!(isRootListing || collection === PROFILE)) return null;

		// An SQL lookup by uri reads every record, since the store computes uri when it's read. db.get doesn't: it splits
		// the URI and looks up its did, collection and rkey on the store's unique index over those three. See get_sql and
		// get_on in https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.24/src/record_store/mod.rs#L1328-L1360
		// and idx_records_v2_identity in https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.24/migrations/postgres/20261011000001_records_v2.sql#L28-L29
		const found = await db.get(subject);

		if (!found) return null;
		// SAFETY: the record store holds JSON.
		const record = found.record as Json;
		const isFollowable = !isRootListing || (isObject(record) && record.kind === FOLLOWED);

		return isFollowable ? { subject, createdAt } : null;
	});
}
