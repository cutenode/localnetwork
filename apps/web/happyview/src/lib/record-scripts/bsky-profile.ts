// What HappyView keeps of app.bsky.actor.profile. Every account's Bluesky profile is kept, at the key `self`, as written:
// the hosted instance backfills all of them and Jetstream keeps them current, so any account's display name and pronouns
// are there when the site asks, including an account that only becomes a manager, gets verified or makes a profile here
// later. The site reads only those two fields (profile pages show the pronouns, and verification statuses compare the
// names). Keeping the record as it came keeps the one HappyView already has, with no copy of this instance's own.
import type { RecordEvent } from 'happyview:ctx';
import type { Decision, Fields } from '../records';

export const keepProfile = (event: Pick<RecordEvent, 'rkey'>): Decision<Fields> =>
	event.rkey === 'self' ? true : null;
