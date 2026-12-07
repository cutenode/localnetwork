// Records by URI, in the order asked for, each once. One HappyView doesn't have is read from its account's PDS when its
// collection is one the reads go through for (lib/pds.ts), and left out otherwise.
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getRecords';
import { inOrder } from '../../../../lib/directory';
import { fetchThrough } from '../../../../lib/pds';

export default async function handle(input: Params): Promise<Output> {
	return { records: inOrder(input.uris, await fetchThrough(input.uris)) };
}
