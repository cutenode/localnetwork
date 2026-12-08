// A TypeScript query script for tests that check what a record script stored, which the app's queries filter again:
// the URIs of every record of `collection`, by record key.
import sql from '../../../happyview-modules/sql';

export default function handle(input: { collection: string }) {
	return sql.raw('SELECT uri FROM happyview_records WHERE collection = $1 ORDER BY rkey', [input.collection]);
}
