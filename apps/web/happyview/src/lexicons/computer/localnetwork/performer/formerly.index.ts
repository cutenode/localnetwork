// Runs before HappyView stores a computer.localnetwork.performer.formerly event: where an old project page went, from
// the root account only, so the site can read it through getRecords and redirect the old address.
//
// Anyone can write this collection to their own repo.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.performer.formerly';
import { rootDid } from '../../../../lib/env';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import { type Decision, isString, recordOf, skip } from '../../../../lib/records';

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.did !== rootDid(ctx.env)) return null;

		if (input.action === 'delete') return true;
		const { project, performer, createdAt } = recordOf(input);

		return isString(project) && isString(performer) && isString(createdAt) ? true : skip(input.uri, 'bad fields');
	});
}
