// The reads the calendar event and Bluesky follow record scripts make of profiles and the root's projects and press
// kits, in raw SQL: they run for records from anyone on the network, and HappyView's record store answers quickly only
// when a query names the accounts it reads, which happyview.db can't do alongside jsonb containment.
import { EPK, marks, PROFILE, PROJECT, query } from '../directory';
import { isArray, isObject, isString } from '../records';

/** One of the root's projects: its URI and the accounts that manage it. */
export type ManagedProject = { uri: string; managers: string[] };

export type RootReads = {
	/** Whether HappyView keeps a Local Network profile for `did`. */
	hasProfile(did: string): Promise<boolean>;
	/** The root's projects `did` manages. */
	projectsManagedBy(did: string): Promise<ManagedProject[]>;
	/**
	 * Whether a press kit by one of `authors`, for one of `projects`, treats people its managers follow differently from
	 * anyone signed in (the "following" audience rule).
	 */
	kitReadsFollows(authors: string[], projects: string[]): Promise<boolean>;
};

const MANAGED_BY = ` FROM happyview_records WHERE did = ? AND collection = ? AND record::jsonb -> 'managers' @> jsonb_build_array(?::text)`;

/** The profiles HappyView keeps, and `rootDid`'s projects and press kits, read from HappyView's records. */
export const rootReads = (rootDid: string): RootReads => ({
	async hasProfile(did) {
		const rows = await query(
			`SELECT 1 AS found FROM happyview_records WHERE did = ? AND collection = ? AND rkey = 'self' LIMIT 1`,
			[did, PROFILE]
		);

		return rows.length > 0;
	},

	async projectsManagedBy(did) {
		const rows = await query<{ uri: string; record: string }>(`SELECT uri, record${MANAGED_BY}`, [
			rootDid,
			PROJECT,
			did
		]);

		return rows.map((row) => {
			const record: Json = JSON.parse(row.record);

			return {
				uri: row.uri,
				managers: isObject(record) && isArray(record.managers) ? record.managers.filter(isString) : []
			};
		});
	},

	async kitReadsFollows(authors, projects) {
		const rows = await query(
			`SELECT 1 AS found FROM happyview_records WHERE collection = ? AND did IN (${marks(authors.length)})` +
				` AND record::jsonb ->> 'project' IN (${marks(projects.length)})` +
				" AND record::jsonb #> '{access,following}' IS DISTINCT FROM record::jsonb #> '{access,anyone}' LIMIT 1",
			[EPK, ...authors, ...projects]
		);

		return rows.length > 0;
	}
});
