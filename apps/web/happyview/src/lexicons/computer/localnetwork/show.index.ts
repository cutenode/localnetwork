// Runs before HappyView stores a computer.localnetwork.show event: a DJ's own shows (naming the profile in its author's
// repo), each announcing the calendar event under its own record key.
//
// Only the DJ announces their own shows. Jetstream sends every account's shows, and anyone can write one naming any
// performer. The queries check again that the DJ is listed, and read the show's times and place from its calendar
// event. Each field kept is checked for its type, since HappyView stores whatever this returns.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.show';
import { profileUri } from '../../../lib/directory';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, type Fields, isObject, type Kept, recordOf, skip, text } from '../../../lib/records';

/** The record as the directory keeps it, or null, logging why it can't be one. */
function view(value: Fields, input: Event): Kept | null {
	const { event } = value;
	const createdAt = text(value.createdAt);
	// The queries find the event by the show's own record key, so a show naming any other event would list that one.
	const ownEvent = `at://${input.did}/community.lexicon.calendar.event/${input.rkey}`;

	if (!(isObject(event) && text(event.uri) === ownEvent && text(event.cid) !== undefined))
		return skip(input.uri, 'bad event');

	if (createdAt === undefined) return skip(input.uri, 'bad createdAt');

	return { performer: value.performer, event: { uri: event.uri, cid: event.cid }, createdAt };
}

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, async () => {
		if (input.action === 'delete') return true;
		const record = recordOf(input);
		const isOwn = input.did !== rootDid(ctx.env) && text(record.performer) === profileUri(input.did);

		if (!isOwn) return skip(input.uri, 'not by its performer');

		return view(record, input);
	});
}
