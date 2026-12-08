// Runs before HappyView stores a computer.localnetwork.follow event: follows of one of the root's projects or of a
// profile the directory keeps, with just the subject and when.
//
// Jetstream sends every account's follows. An account following its own profile is left out, so it can't count itself.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.follow';
import db from 'happyview.db';
import { PROJECT, uriParts } from '../../../lib/directory';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, isString, recordOf } from '../../../lib/records';

const PROFILE = 'computer.localnetwork.profile';

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, async () => {
		if (input.action === 'delete') return true;
		const { subject, createdAt } = recordOf(input);

		if (!(isString(subject) && isString(createdAt))) return null;

		if (subject === `at://${input.did}/${PROFILE}/self`) return null;
		const [owner, collection] = uriParts(subject) ?? [];
		const isRootProject = collection === PROJECT && owner === rootDid(ctx.env);

		if (!(isRootProject || collection === PROFILE)) return null;

		// An SQL lookup by uri reads every record, since the store computes uri when it's read. db.get doesn't: it splits
		// the URI and looks up its did, collection and rkey on the store's unique index over those three. See get_sql and
		// get_on in https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.24/src/record_store/mod.rs#L1328-L1360
		// and idx_records_v2_identity in https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.24/migrations/postgres/20261011000001_records_v2.sql#L28-L29
		return (await db.get(subject)) ? { subject, createdAt } : null;
	});
}
