import type { RecordCtx, RecordEvent } from 'happyview:ctx';
import { rootDid } from '../src/lib/env';
import { keepVerification } from '../src/lib/record-scripts/bsky-verification';
import { skipOnError } from '../src/lib/record-scripts/skip';

export default function handle(input: RecordEvent, ctx: RecordCtx) {
	return skipOnError(input.uri, () => keepVerification(input, rootDid(ctx.env)));
}
