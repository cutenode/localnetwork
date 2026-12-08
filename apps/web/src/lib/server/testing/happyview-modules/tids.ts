// `internal.tids` for the TypeScript scripts FakeHappyView runs (vite.config.ts points the specifier here), as
// happyview-quickjs's builtins.rs answers it.
import { TID } from '@atproto/common-web';

export default {
	create: () => TID.nextStr(),
	/** The TID for Unix milliseconds `ms`, with clock id 0. */
	to_tid: (ms: number) => TID.fromTime(Math.trunc(ms) * 1000, 0).str,
	/** A TID's Unix milliseconds. */
	from_tid(tid: string): number {
		if (!TID.is(tid)) throw new Error(`invalid TID: ${tid}`);

		return Math.floor(TID.fromStr(tid).timestamp() / 1000);
	}
};
