// A TypeScript record script for happyview.test.ts, which decides by rkey what happens to a record event. It imports
// the modules by path, where a project script names them (`internal.logging`), since the app's type check doesn't know
// those names.
import type { JsonObject } from '@atproto/lex-json';
import log from '../../../happyview-modules/logging';

type Event = { action: string; rkey: string; record: { value: string } | null };

export default function handle(input: Event, ctx: JsonObject) {
	log.info(`${input.action} ${input.rkey}`);

	if (input.rkey === 'skip' || (input.rkey === 'keep' && input.action === 'delete')) return undefined;

	if (input.rkey === 'null') return null;

	if (input.rkey === 'replace') return { replaced: input.record?.value };

	if (input.rkey === 'context') {
		log.info(JSON.stringify(input));

		return { input, ctx };
	}

	if (input.rkey === 'fail') throw new Error('broken');

	// Changes the event it was given, which is a copy.
	if (input.record) input.record.value = 'changed';

	return input.rkey === 'other' ? 'kept' : true;
}
