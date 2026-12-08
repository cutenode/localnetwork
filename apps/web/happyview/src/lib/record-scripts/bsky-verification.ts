// What HappyView keeps of app.bsky.graph.verification. Jetstream sends every account's verifications, and the site only
// reads the ones the root account issued, so only the root's get in, as written: the app checks each one when it reads
// it.
import type { RecordEvent } from 'happyview:ctx';
import type { Decision, Fields } from '../records';

export const keepVerification = (event: Pick<RecordEvent, 'did'>, rootDid: string): Decision<Fields> =>
	event.did === rootDid ? true : null;
