// Runs before HappyView stores a computer.localnetwork.profile event: every account's profile at the key `self`, as
// written, when every field the site reads has the type it expects.
//
// Anyone can have a profile page; searchPerformers only reads the ones the root lists.
import type { Event } from 'happyview:lexicons/computer.localnetwork.profile';
import { skipOnError } from '../../../lib/record-scripts/skip';
import {
	type Decision,
	type Fields,
	isFee,
	isInteger,
	isList,
	isObject,
	isString,
	isStrings,
	optional,
	recordOf,
	skip
} from '../../../lib/records';

const isLocation = (value: Json | undefined) =>
	isObject(value) &&
	isString(value.city) &&
	isString(value.country) &&
	optional(isString, value.region) &&
	optional(isInteger, value.latE6) &&
	optional(isInteger, value.lngE6);

const isLink = (value: Json | undefined) =>
	isObject(value) && isString(value.kind) && isString(value.url) && optional(isString, value.label);

const isBlob = (value: Json | undefined) =>
	isObject(value) && isObject(value.ref) && isString(value.ref.$link) && isString(value.mimeType);

const isMix = (value: Json | undefined) => isObject(value) && isString(value.title) && isString(value.url);

/** A check for an object whose `fields`, when present, are integers. */
const hasIntegers =
	(...fields: string[]) =>
	(value: Json | undefined) =>
		isObject(value) && fields.every((field) => optional(isInteger, value[field]));

/** Why the site can't read this profile, or undefined when every field it reads has the type it expects. */
function problem(value: Fields): string | undefined {
	const { basics, performer, promoter } = value;

	if (!(isObject(basics) && isString(basics.name))) return 'no basics.name';

	if (!(isString(value.createdAt) && isString(value.updatedAt))) return 'bad timestamps';

	if (!(optional(isString, basics.bio) && optional(isString, basics.pronouns))) return 'bad bio or pronouns';

	if (!optional(isLocation, basics.location)) return 'bad location';

	if (!optional(isList(isLink), basics.links)) return 'bad links';

	if (!optional(isBlob, basics.avatar)) return 'bad avatar';

	if (performer !== undefined) {
		if (!isObject(performer)) return 'bad performer';

		for (const field of ['tagline', 'lookingFor']) if (!optional(isString, performer[field])) return `bad ${field}`;

		for (const field of ['genres', 'formats', 'setTypes', 'highlights'])
			if (!optional(isStrings, performer[field])) return `bad ${field}`;

		if (!optional(isList(isFee), performer.fees)) return 'bad fees';

		if (!optional(isList(isMix), performer.mixes)) return 'bad mixes';

		if (!optional(isInteger, performer.activeSince)) return 'bad activeSince';

		if (!optional(hasIntegers('radiusKm'), performer.travel)) return 'bad travel';

		if (!optional(hasIntegers('min', 'max'), performer.capacity)) return 'bad capacity';

		if (!optional(hasIntegers('minMinutes', 'maxMinutes'), performer.setLength)) return 'bad setLength';
	}

	if (promoter !== undefined && !(isObject(promoter) && optional(isList(isLocation), promoter.cities)))
		return 'bad promoter';
}

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.rkey !== 'self') return null;

		if (input.action === 'delete') return true;
		const why = problem(recordOf(input));

		return why ? skip(input.uri, why) : true;
	});
}
