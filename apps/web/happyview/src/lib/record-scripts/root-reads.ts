// The reads the calendar event and Bluesky follow record scripts make: they run for records from anyone on the network,
// and HappyView's record store answers quickly only when a query names the accounts it reads, so each read is keyed by
// the account or by the root.
import { EPK, PROFILE, profileUri, query } from '../directory';

export type RootReads = {
	/** Whether HappyView keeps a Local Network profile for `did`. */
	hasProfile(did: string): Promise<boolean>;
	/**
	 * Whether one of the root's press kits for `did`'s own profile treats people they follow differently from anyone
	 * signed in (the "following" audience rule).
	 */
	kitReadsFollows(did: string): Promise<boolean>;
};

/** `rootDid`'s press kits, and the profiles HappyView keeps. */
export const rootReads = (rootDid: string): RootReads => ({
	async hasProfile(did) {
		const rows = await query(
			`SELECT 1 AS found FROM happyview_records WHERE did = ? AND collection = ? AND rkey = 'self' LIMIT 1`,
			[did, PROFILE]
		);

		return rows.length > 0;
	},

	async kitReadsFollows(did) {
		const rows = await query(
			`SELECT 1 AS found FROM happyview_records WHERE did = ? AND collection = ?` +
				` AND record::jsonb #> '{access,following}' IS DISTINCT FROM record::jsonb #> '{access,anyone}'` +
				` AND record::jsonb ->> 'performer' = ? LIMIT 1`,
			[rootDid, EPK, profileUri(did)]
		);

		return rows.length > 0;
	}
});
