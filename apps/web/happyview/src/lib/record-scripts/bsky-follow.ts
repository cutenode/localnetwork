// What HappyView keeps of app.bsky.graph.follow. Jetstream sends every Bluesky follow on the network (about 40 a
// second), and the site only reads the follows of a DJ with a press kit that treats people they follow differently from
// anyone signed in (the "following" audience rule), so only theirs get in, keeping just the subject and when. It runs
// for every follow on the network, so it's one read keyed by the root, which finds nothing for nearly every follow.
import type { RecordEvent } from 'happyview:ctx';
import { type Decision, type Fields, isString, recordOf } from '../records';
import type { RootReads } from './root-reads';

export async function keepFollow(
	event: RecordEvent,
	reads: Pick<RootReads, 'kitReadsFollows'>
): Promise<Decision<Fields>> {
	const { subject, createdAt } = recordOf(event);

	if (!isString(subject) || !isString(createdAt)) return null;

	return (await reads.kitReadsFollows(event.did)) ? { subject, createdAt } : null;
}
