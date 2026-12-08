// One account's records of one collection, by record key, last first, as com.atproto.repo.listRecords lists them.
//
// The cursor is the last record key of the page before, and only comes back when there's another page. When HappyView
// has none of them and the collection is one the reads go through for, they're read from the account's PDS (lib/pds.ts).
// The db library can't sort by record key or start after one, so this stays SQL.
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.listRecords';
import { pageSize, query, type SqlValue, text } from '../../../../lib/directory';
import { listThrough } from '../../../../lib/pds';

export default async function handle(input: Params): Promise<Output> {
	const actor = text(input.actor);
	const collection = text(input.collection);
	const cursor = text(input.cursor);

	if (!actor || !collection) return { records: [] };

	const limit = pageSize(input.limit, 50, 100);
	const args: SqlValue[] = cursor ? [actor, collection, cursor, limit + 1] : [actor, collection, limit + 1];

	const rows = await query<{ uri: string; cid: string; rkey: string; record: string }>(
		`SELECT uri, cid, rkey, record FROM happyview_records WHERE did = ? AND collection = ?` +
			`${cursor ? ' AND rkey COLLATE "C" < ?' : ''} ORDER BY rkey COLLATE "C" DESC LIMIT ?`,
		args
	);

	if (rows.length === 0) {
		const through = await listThrough(actor, collection, limit, cursor);

		if (through) return through;
	}

	return {
		records: rows.slice(0, limit).map((row) => ({ uri: row.uri, cid: row.cid, value: JSON.parse(row.record) })),
		cursor: rows.length > limit ? rows[limit - 1].rkey : undefined
	};
}
