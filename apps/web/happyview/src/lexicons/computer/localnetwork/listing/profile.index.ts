// Runs before HappyView stores a computer.localnetwork.listing.profile event: staff listing a DJ, from the root account
// only, keyed by the DID it names.
//
// Anyone can write this collection to their own repo, and searchPerformers finds the profile by the key.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.listing.profile';
import { rootDid } from '../../../../lib/env';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import { type Decision, isString, recordOf } from '../../../../lib/records';

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.did !== rootDid(ctx.env)) return null;

		if (input.action === 'delete') return true;
		const { subject, createdAt } = recordOf(input);

		return subject === input.rkey && isString(createdAt) ? true : null;
	});
}
