// What HappyView keeps of community.lexicon.calendar.event. Jetstream sends every account's calendar events, from every
// calendar app, so only the root's (published public party events' copies) and those by an account with a Local Network
// profile (a DJ's own shows' events) get in: the site reads only its own and its shows' events. The check is on the
// author, not on a show naming the event, since the event can arrive before its show. They're kept as written: the
// announce form keeps what other calendar apps added, and the app checks each one against its lexicon.
import type { RecordEvent } from 'happyview:ctx';
import type { Decision, Fields } from '../records';
import type { RootReads } from './root-reads';

export async function keepCalendarEvent(
	event: Pick<RecordEvent, 'did'>,
	rootDid: string,
	reads: Pick<RootReads, 'hasProfile'>
): Promise<Decision<Fields>> {
	if (event.did === rootDid) return true;

	return (await reads.hasProfile(event.did)) ? true : null;
}
