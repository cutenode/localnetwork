// What HappyView keeps of community.lexicon.calendar.rsvp. Jetstream sends every account's RSVPs, from every calendar
// app, so only RSVPs to the root's calendar events (published public party events' copies) get in, keeping just the event
// and the answer. The check is on the subject's URI, not on HappyView having the event, so an RSVP that arrives before
// its event isn't lost.
import type { RecordEvent } from 'happyview:ctx';
import { type Decision, type Fields, isObject, isString, recordOf } from '../records';

const CALENDAR_EVENT = 'community.lexicon.calendar.event';

export function keepRsvp(event: RecordEvent, rootDid: string): Decision<Fields> {
	const { subject, status } = recordOf(event);

	if (!isObject(subject) || !isString(subject.uri) || !isString(subject.cid)) return null;

	if (!isString(status) || !subject.uri.startsWith(`at://${rootDid}/${CALENDAR_EVENT}/`)) return null;

	return { subject: { uri: subject.uri, cid: subject.cid }, status };
}
