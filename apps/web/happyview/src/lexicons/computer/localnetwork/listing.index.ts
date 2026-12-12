// Runs before HappyView stores a computer.localnetwork.listing event: staff listing an act, party or venue, from the
// root account only, when every field the directory reads has its type.
//
// The root writes these from the space on every change, and anyone can write this collection to their own repo.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.listing';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import {
	type Decision,
	type Fields,
	isList,
	isObject,
	isString,
	isStrings,
	optional,
	recordOf,
	skip
} from '../../../lib/records';

const KINDS = new Set(['act', 'party', 'venue']);

const isPeople = isList((value) => isObject(value) && isString(value.did) && isString(value.role));

/** Why the directory can't read this listing, or undefined when it can. */
function problem(value: Fields): string | undefined {
	if (!(isString(value.kind) && KINDS.has(value.kind))) return 'unknown kind';

	if (!isString(value.name)) return 'no name';

	if (!isPeople(value.people)) return 'bad people';

	if (!optional(isStrings, value.managers)) return 'bad managers';

	if (!isString(value.updatedAt)) return 'bad updatedAt';
}

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.did !== rootDid(ctx.env)) return skip(input.uri, 'not the root');

		if (input.action === 'delete') return true;
		const why = problem(recordOf(input));

		return why ? skip(input.uri, why) : true;
	});
}
