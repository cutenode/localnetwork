import type { RecordCtx, RecordEvent } from 'happyview:ctx';
import { userinputSpace } from '../src/lib/env';
import { skipOnError } from '../src/lib/record-scripts/skip';
import { keepSpace } from '../src/lib/record-scripts/userinput-space';

export default function handle(input: RecordEvent, ctx: RecordCtx) {
	return skipOnError(input.uri, () => keepSpace(input, userinputSpace(ctx.env)));
}
