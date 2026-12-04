import type { RecordCtx, RecordEvent } from 'happyview:ctx';
import { rootDid } from '../src/lib/env';
import { keepRsvp } from '../src/lib/record-scripts/calendar-rsvp';
import { skipOnError } from '../src/lib/record-scripts/skip';

export default function handle(input: RecordEvent, ctx: RecordCtx) {
	// A delete needs no script variables, so it applies even with them unset.
	return skipOnError(input.uri, () => (input.action === 'delete' ? true : keepRsvp(input, rootDid(ctx.env))));
}
