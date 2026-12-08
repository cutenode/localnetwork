// What HappyView keeps of app.bsky.graph.follow. Jetstream sends every Bluesky follow on the network (about 40 a
// second), and the site only reads the follows of the managers of a project with a press kit that treats people they
// follow differently from anyone signed in (the "following" audience rule, which any of its managers' follows meet), so
// only theirs get in, keeping just the subject and when. It runs for every follow on the network, so it first looks for
// root projects the follower manages (none, for nearly every follow), then for press kits of those, by the root or one
// of their managers (the ones the press kit script keeps), that read follows.
import type { RecordEvent } from 'happyview:ctx';
import { type Decision, type Fields, isString, recordOf } from '../records';
import type { RootReads } from './root-reads';

export async function keepFollow(
	event: RecordEvent,
	rootDid: string,
	reads: Pick<RootReads, 'projectsManagedBy' | 'kitReadsFollows'>
): Promise<Decision<Fields>> {
	const { subject, createdAt } = recordOf(event);

	if (!isString(subject) || !isString(createdAt)) return null;
	const projects = await reads.projectsManagedBy(event.did);

	if (!projects.length) return null;
	const authors = [...new Set([rootDid, ...projects.flatMap((project) => project.managers)])];

	if (
		!(await reads.kitReadsFollows(
			authors,
			projects.map((project) => project.uri)
		))
	)
		return null;

	return { subject, createdAt };
}
