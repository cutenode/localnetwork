// How many accounts are going to and interested in one of the root's calendar events, and the asking account's RSVPs
// to it, if any. Each account counts once, by its latest RSVP to the event: record keys are TIDs, so within one account
// the greatest URI is the newest.
import db, { type RecordEnvelope } from 'happyview.db';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getRsvpStatus';
import { compareBytes } from '../../../../lib/checks';
import { text } from '../../../../lib/directory';

const RSVP = 'community.lexicon.calendar.rsvp';

const GOING = 'community.lexicon.calendar.rsvp#going';

const INTERESTED = 'community.lexicon.calendar.rsvp#interested';

/** What the RSVP record script keeps: the event and the answer, as strings. */
type Rsvp = { uri: string; status: string };

const rsvpOf = (envelope: RecordEnvelope): Rsvp => ({ uri: envelope.uri, status: String(envelope.record.status) });

export default async function handle(input: Params): Promise<Output> {
	const subject = text(input.subject) ?? '';
	// Anyone can RSVP, so the accounts that did aren't ones any root record names, and raw SQL over every RSVP takes the
	// store too long. The db library finds an event's RSVPs by its index, a page at a time.
	const latest = new Map<string, Rsvp>();
	let cursor: string | null | undefined;

	do {
		const page = await db.records(RSVP).where('subject.uri', '=', subject).limit(100).cursor(cursor).run();

		for (const envelope of page.records) {
			const kept = latest.get(envelope.did);

			if (!kept || compareBytes(envelope.uri, kept.uri) > 0) latest.set(envelope.did, rsvpOf(envelope));
		}

		cursor = page.cursor;
	} while (cursor);

	const statuses = [...latest.values()].map((rsvp) => rsvp.status);
	const actor = text(input.actor);

	const mine = actor
		? await db.records(RSVP).did(actor).where('subject.uri', '=', subject).limit(100).run()
		: { records: [] };

	return {
		going: statuses.filter((status) => status === GOING).length,
		interested: statuses.filter((status) => status === INTERESTED).length,
		rsvps: mine.records.map(rsvpOf).sort((a, b) => compareBytes(a.uri, b.uri))
	};
}
