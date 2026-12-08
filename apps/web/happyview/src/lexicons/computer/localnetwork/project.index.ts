// Runs before HappyView stores a computer.localnetwork.project event, and lets in only the root account's records whose
// fields the directory reads have the types it expects.
//
// Jetstream filters by collection, not by account, and anyone can write this collection to their own repo. HappyView
// stores a record anyway when this script fails, so it checks types instead of trusting them.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.project';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import {
	type Decision,
	type Fields,
	isArray,
	isFee,
	isInteger,
	isObject,
	isString,
	isStrings,
	optional,
	recordOf,
	skip
} from '../../../lib/records';

const STATUSES = new Set(['active', 'hidden', 'archived']);

/** `value`, with absent and false both read as an empty object, so a profile can leave travel, fees and capacity out. */
const orEmpty = (value: Json | undefined): Json => (value === undefined || value === false ? {} : value);

/** Why the directory can't serve this record, or undefined when every field its queries read has the type they expect. */
function problem(value: Fields): string | undefined {
	const { profile } = value;
	const location = isObject(profile) ? profile.location : undefined;

	if (!isObject(profile) || !isObject(location)) return 'no profile.location';

	if (!(isString(value.slug) && isString(value.status) && STATUSES.has(value.status) && isStrings(value.managers)))
		return 'bad slug, status, or managers';

	if (!(isString(value.createdAt) && isString(value.updatedAt))) return 'bad timestamps';

	if (!(isString(profile.name) && isString(profile.kind) && isStrings(profile.genres)))
		return 'bad name, kind, or genres';

	if (!(isString(location.city) && isString(location.country) && optional(isString, location.region)))
		return 'bad place';

	if (!(optional(isInteger, location.latE6) && optional(isInteger, location.lngE6))) return 'bad coordinates';

	for (const field of ['tagline', 'bio', 'lookingFor']) if (!optional(isString, profile[field])) return `bad ${field}`;

	for (const field of ['highlights', 'formats', 'setTypes'])
		if (!optional(isStrings, profile[field])) return `bad ${field}`;

	const [travel, fees, capacity] = [orEmpty(profile.travel), orEmpty(profile.fees), orEmpty(profile.capacity)];

	if (!(isObject(travel) && optional(isInteger, travel.radiusKm))) return 'bad travel';

	// Fee levels as a list, or the one fee older records have. An object's fields aren't checked, as it has no items.
	if (!(isObject(fees) && optional(isFee, profile.fee))) return 'bad fee';

	if (isArray(fees) && !fees.every(isFee)) return 'bad fee';

	if (!(isObject(capacity) && optional(isInteger, capacity.min) && optional(isInteger, capacity.max)))
		return 'bad capacity';
}

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.did !== rootDid(ctx.env)) return null;

		if (input.action === 'delete') return true;
		const why = problem(recordOf(input));

		return why ? skip(input.uri, why) : true;
	});
}
