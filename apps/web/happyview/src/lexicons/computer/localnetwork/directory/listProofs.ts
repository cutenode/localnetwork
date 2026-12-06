// One account's Keytrace proofs as its PDS has them now, for a claim that rests on one: the index can still have a proof
// its owner took back, so it's never asked.
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.listProofs';
import { text } from '../../../../lib/directory';
import { listLive } from '../../../../lib/pds';

const CLAIM = 'dev.keytrace.claim';

export default async function handle(input: Params): Promise<Output> {
	return { records: await listLive(text(input.actor) ?? '', CLAIM) };
}
