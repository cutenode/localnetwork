// Runs before HappyView stores a computer.localnetwork.city event: a city's point for nearby search, from the root
// account only, when its address names a city and country and its geo has both coordinates.
//
// Anyone can write this collection to their own repo, so only the root's count: performers.ts joins a profile's city to
// the root's point for it.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.city';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, type Fields, isObject, isString, optional, recordOf, skip } from '../../../lib/records';

/** Why the directory can't read this point, or undefined when it can. */
function problem({ address, geo, source, createdAt }: Fields): string | undefined {
	const named = isObject(address) && isString(address.locality) && isString(address.country);

	if (!named || !optional(isString, address.region)) return 'bad address';

	if (!isObject(geo) || !isString(geo.latitude) || !isString(geo.longitude)) return 'bad geo';

	if (!isString(source)) return 'bad source';

	if (!isString(createdAt)) return 'bad createdAt';
}

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.did !== rootDid(ctx.env)) return skip(input.uri, 'not the root');

		if (input.action === 'delete') return true;
		const reason = problem(recordOf(input));

		return reason ? skip(input.uri, reason) : true;
	});
}
