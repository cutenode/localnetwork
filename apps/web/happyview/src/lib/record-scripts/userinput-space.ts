// What HappyView keeps of app.userinput.space. Jetstream sends every userinput.app space, and bug reports only point at
// Local Network's own (`space`), so only that one gets in, as written. Its CID is what a report pins.
import type { RecordEvent } from 'happyview:ctx';
import type { Decision, Fields } from '../records';

export const keepSpace = (event: Pick<RecordEvent, 'uri'>, space: string): Decision<Fields> =>
	event.uri === space ? true : null;
