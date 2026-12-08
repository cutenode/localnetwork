// Runs before HappyView stores a computer.localnetwork.show event: shows by accounts that manage the root's project
// they name, with only the fields the queries and listings read.
//
// Jetstream sends every account's shows, and anyone can write one naming any project (the queries check again, so a
// manager who leaves takes their shows off the listings). Each field kept is checked for its type, since HappyView
// stores whatever this returns.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.show';
import { rootProject } from '../../../lib/directory';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import {
	type Decision,
	type Fields,
	isInteger,
	isObject,
	type Kept,
	managedBy,
	recordOf,
	skip,
	text
} from '../../../lib/records';

/** The last day of each month, February in a common year. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const isLeap = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);

/**
 * `value` when it's a time the directory's queries can read as an instant: an RFC 3339 date and time with its UTC offset,
 * every field in range. The record store's Postgres compares shows' times, and a time it can't read fails the whole
 * query.
 */
function instant(value: Json | undefined): string | undefined {
	const match = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?(?:Z|[+-](\d\d):(\d\d))$/.exec(text(value) ?? '');

	if (!match) return undefined;

	// Z has no offset fields, which read as zero.
	const [year, month, day, hour, minute, second, offsetHours, offsetMinutes] = match
		.slice(1)
		.map((field) => Number(field ?? 0));

	const days = month === 2 && isLeap(year) ? 29 : MONTH_DAYS[month - 1];
	const isDate = month >= 1 && month <= 12 && day >= 1 && day <= days;
	const isTime = hour <= 23 && minute <= 59 && second <= 59 && offsetHours <= 15 && offsetMinutes <= 59;

	return isDate && isTime ? match[0] : undefined;
}

/** Only http(s) links: listings make the ticket link clickable, and the lexicon's uri format also lets javascript: in. */
const webLink = (value: Json | undefined) => {
	const link = text(value);

	return link !== undefined && /^https?:\/\//i.test(link) ? link : undefined;
};

/** The record as the directory keeps it, or null, logging why it can't be one. */
function view(value: Fields, uri: string): Kept | null {
	const { event, location: place } = value;
	const [name, startsAt, createdAt] = [text(value.name), instant(value.startsAt), text(value.createdAt)];

	if (!(isObject(event) && text(event.uri) !== undefined && text(event.cid) !== undefined))
		return skip(uri, 'bad event');

	if (name === undefined || startsAt === undefined || createdAt === undefined) return skip(uri, 'bad name or times');

	// The coordinates find the venue's clock and place the show on a map, so a show without them can't be listed.
	if (!(isObject(place) && text(place.city) !== undefined && text(place.country) !== undefined))
		return skip(uri, 'bad place');

	if (!(isInteger(place.latE6) && isInteger(place.lngE6))) return skip(uri, 'bad place');

	return {
		project: value.project,
		event: { uri: event.uri, cid: event.cid },
		name,
		startsAt,
		endsAt: instant(value.endsAt),
		venue: text(value.venue),
		location: {
			city: place.city,
			region: text(place.region),
			country: place.country,
			latE6: place.latE6,
			lngE6: place.lngE6
		},
		status: text(value.status),
		tickets: webLink(value.tickets),
		createdAt
	};
}

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, async () => {
		if (input.action === 'delete') return true;
		const record = recordOf(input);
		const project = text(record.project);

		if (project === undefined) return null;
		const found = await rootProject(rootDid(ctx.env), project);

		if (!(found && managedBy(found, input.did))) return null;

		return view(record, input.uri);
	});
}
