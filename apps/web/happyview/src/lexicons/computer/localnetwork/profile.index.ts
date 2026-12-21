// Runs before HappyView stores a computer.localnetwork.profile event: every account's profile at the key `self`, as
// written, when every field the site reads has the type it expects and its places fit their lexicon.
//
// Anyone can have a profile page; searchPerformers only reads the ones the root lists.
import type { Event } from 'happyview:lexicons/computer.localnetwork.profile';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, type Fields, isObject, isString, optional, recordOf, skip } from '../../../lib/records';
import { basicsProblem, isPlaces, performerProblem } from '../../../lib/sections';

/** Why the site can't read this profile, or undefined when every field it reads has the type it expects. */
function problem(value: Fields): string | undefined {
	const { performer, promoter } = value;
	const basics = basicsProblem(value.basics);

	if (basics) return basics;

	if (!(isString(value.createdAt) && isString(value.updatedAt))) return 'bad timestamps';

	if (!optional(isString, value.alias)) return 'bad alias';

	if (performer !== undefined) {
		if (!isObject(performer)) return 'bad performer';
		const why = performerProblem(performer);

		if (why) return why;
	}

	if (promoter !== undefined && !(isObject(promoter) && optional(isPlaces, promoter.cities))) return 'bad promoter';
}

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.rkey !== 'self') return null;

		if (input.action === 'delete') return true;
		const why = problem(recordOf(input));

		return why ? skip(input.uri, why) : true;
	});
}
