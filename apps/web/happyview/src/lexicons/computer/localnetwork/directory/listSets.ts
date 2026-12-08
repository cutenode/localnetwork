// The sets some accounts published, most recently played first, then by URI so ties have a stable order.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.listSets';
import { marks, pageSize, sets } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const { actors } = input;

	return {
		sets: await sets(
			rootDid(ctx.env),
			` AND s.did IN (${marks(actors.length)})`,
			[...actors, pageSize(input.limit, 50, 100)],
			` ORDER BY (s.record::jsonb ->> 'date') COLLATE "C" DESC NULLS LAST, s.uri COLLATE "C" LIMIT ?`
		)
	};
}
