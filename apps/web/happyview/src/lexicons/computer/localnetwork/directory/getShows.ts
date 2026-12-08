// Shows by URI, past ones too, in the order asked for, each once. Ones the directory doesn't list are left out.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getShows';
import { atUris, inOrder } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { showRows, showViewOf } from '../../../../lib/shows';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const { clause, values } = atUris(input.uris, 's.');
	const rows = await showRows(rootDid(ctx.env), ` AND ${clause}`, values, '');

	return { shows: inOrder(input.uris, new Map(rows.map((row) => [row.uri, row]))).map((row) => showViewOf(row)) };
}
