import type { RequestStatus } from '#lib/types.ts';

/** Where a DJ stands with Find DJs, as the edit bar's menu on their profile shows it: listed since, or their open request to be. */
export type FindDjsStanding = {
	listedAt: string | null;
	request: { repoDid: string; rkey: string; status: RequestStatus } | null;
};

/** The signed-in DJ's standing, through `/api/find-djs`. Throws on an error response, so the menu can say it couldn't check. */
export async function fetchFindDjs(): Promise<FindDjsStanding> {
	const response = await fetch('/api/find-djs');

	if (!response.ok) throw new Error(`/api/find-djs answered ${response.status}`);

	// SAFETY: /api/find-djs is this app's own endpoint (src/routes/api/find-djs/+server.ts), whose body `satisfies FindDjsStanding`.
	return (await response.json()) as FindDjsStanding;
}
