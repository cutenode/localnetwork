import type { RecordCtx, RecordEvent } from 'happyview:ctx';
import { rootDid } from '../src/lib/env';
import { keepCalendarEvent } from '../src/lib/record-scripts/calendar-event';
import { rootReads } from '../src/lib/record-scripts/root-reads';
import { skipOnError } from '../src/lib/record-scripts/skip';

export default function handle(input: RecordEvent, ctx: RecordCtx) {
	return skipOnError(input.uri, () => {
		// A delete needs no script variables, so it applies even with them unset.
		if (input.action === 'delete') return true;
		const root = rootDid(ctx.env);

		return keepCalendarEvent(input, root, rootReads(root));
	});
}
