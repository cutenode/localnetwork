// Sets by URI, in the order asked for, each once. Ones the record script kept out are left out.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getSets';
import { atUris, inOrder, sets } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const { clause, values } = atUris(input.uris, 's.');
	const found = await sets(rootDid(ctx.env), ` AND ${clause}`, values, '', input.inactive);

	return { sets: inOrder(input.uris, new Map(found.map((set) => [set.uri, set]))) };
}
