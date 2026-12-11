// Shows by URI, past ones too, in the order asked for, each once. Ones the directory doesn't list are left out.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getShows';
import { atUris, inOrder } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { showRows, showViews } from '../../../../lib/shows';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const { clause, values } = atUris(input.uris, 's.');
	const root = rootDid(ctx.env);
	const rows = await showRows(root, ` AND ${clause}`, values, '');
	const page = inOrder(input.uris, new Map(rows.map((row) => [row.uri, { row }])));

	return { shows: await showViews(root, page) };
}
