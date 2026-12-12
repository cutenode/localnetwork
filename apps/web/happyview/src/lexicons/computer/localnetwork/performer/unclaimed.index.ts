// Runs before HappyView stores a computer.localnetwork.performer.unclaimed event: a DJ a lineup names before they have
// a profile, from the root account only, when every field the directory reads has its type.
//
// The root writes these for the hosts who add them, and anyone can write this collection to their own repo, so only the
// root's count: a lineup credits the root's record, and a claim on it is only real when the root wrote it.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.performer.unclaimed';
import { rootDid } from '../../../../lib/env';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import {
	type Decision,
	type Fields,
	isList,
	isObject,
	isString,
	optional,
	recordOf,
	skip
} from '../../../../lib/records';

const isLinks = isList((value) => isObject(value) && isString(value.kind) && isString(value.url));

/** Why the directory can't read this DJ, or undefined when it can. */
function problem(value: Fields): string | undefined {
	if (!isString(value.name)) return 'no name';

	if (!optional(isLinks, value.links)) return 'bad links';

	if (!optional(isString, value.claimedBy)) return 'bad claimedBy';

	if (!isString(value.createdAt)) return 'bad createdAt';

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
