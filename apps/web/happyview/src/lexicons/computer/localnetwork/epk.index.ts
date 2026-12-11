// Runs before HappyView stores a computer.localnetwork.epk event: the root's press kits naming a DJ's profile, kept as
// written.
//
// Jetstream sends every account's press kits, and anyone can write one. The root holds every performer's press kits,
// which is all the site reads, and the app checks each one against its lexicon.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.epk';
import { PROFILE, uriParts } from '../../../lib/directory';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, isString, recordOf } from '../../../lib/records';

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, async () => {
		if (input.action === 'delete') return true;
		const root = rootDid(ctx.env);

		if (input.did !== root) return null;
		const { performer } = recordOf(input);
		const [, collection, rkey] = (isString(performer) && uriParts(performer)) || [];

		return collection === PROFILE && rkey === 'self' ? true : null;
	});
}
