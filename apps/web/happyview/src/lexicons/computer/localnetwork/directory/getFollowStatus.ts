// How many accounts follow a project or a profile, and the asking account's follows of it, if any. An account that wrote
// two follows of one subject counts once, and unfollowing deletes both.
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getFollowStatus';
import db from 'happyview.db';
import { FOLLOW, text } from '../../../../lib/directory';

export default async function handle(input: Params): Promise<Output> {
	const subject = text(input.subject) ?? '';
	const actor = text(input.actor);
	// Anyone can follow, so the followers aren't accounts any root record names, and raw SQL over every follow takes the
	// store too long. The db library finds a subject's follows by its index, a page at a time.
	const followers = new Set<string>();
	let cursor: string | null | undefined;

	do {
		const page = await db.records(FOLLOW).where('subject', '=', subject).limit(100).cursor(cursor).run();

		for (const follow of page.records) followers.add(follow.did);
		cursor = page.cursor;
	} while (cursor);

	if (!actor) return { followers: followers.size, follows: [] };

	const own = await db.records(FOLLOW).did(actor).where('subject', '=', subject).limit(100).run();

	// Record keys are TIDs, so URI order is the order they were written in.
	return { followers: followers.size, follows: own.records.map((follow) => follow.uri).sort() };
}
