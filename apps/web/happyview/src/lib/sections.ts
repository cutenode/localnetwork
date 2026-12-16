// Checks for the sections (computer.localnetwork.section.defs) the directory reads of a profile.
import { isPlace } from './places';
import { type Fields, isFee, isInteger, isList, isObject, isString, isStrings, optional } from './records';

/** As promoter cities are checked: each a place (an address within its bounds, or another kind kept as written). */
export const isPlaces = isList(isPlace);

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

/**
 * Why the directory can't read a basics section, or undefined when every field it reads has the type it expects and
 * its place fits its lexicon.
 */
export function basicsProblem(basics: Json | undefined): string | undefined {
	if (!(isObject(basics) && isString(basics.name))) return 'no basics.name';

	if (!(optional(isString, basics.bio) && optional(isString, basics.pronouns))) return 'bad bio or pronouns';

	if (!optional(isPlace, basics.location)) return 'bad location';

	if (!optional(isList(isLink), basics.links)) return 'bad links';

	if (!optional(isBlob, basics.avatar)) return 'bad avatar';
}

/** Why the directory can't read a performer section, or undefined when every field it reads has the type it expects. */
export function performerProblem(performer: Fields): string | undefined {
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
