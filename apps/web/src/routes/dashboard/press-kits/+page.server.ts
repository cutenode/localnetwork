import type { EpkWaiting } from '#lib/epk.ts';
import { requireViewer } from '#lib/server/http.ts';
import type { PageServerLoad } from './$types';

/**
 * The press kits of every performer the viewer manages them for: their own as a DJ (once their profile has the DJ
 * section), then each DJ whose space gives them presskits.manage. Each performer's parts stream in on their own.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = requireViewer(locals, url);
	const { app } = locals;
	const [teams, profile] = await Promise.all([app.teams.managedBy(viewer.did), app.profiles.get(viewer.did)]);
	const isDj = profile?.record.performer !== undefined;
	const shown = teams.filter((team) => team.ref.did !== viewer.did || isDj);
	// Each performer told apart from another of its name, since a new press kit goes to the one picked here.
	const named = await app.performerRegistry.withDetails(shown);

	return {
		viewerDid: viewer.did,
		deleted: url.searchParams.has('deleted'),
		teams: named.map((team) => ({
			name: team.name,
			detail: team.detail,
			uri: team.uri,
			href: team.href,
			dashboard: app.epks.dashboard(team),
			waiting: app.epks.waiting(team).then((list) =>
				list.map(({ epk, requester, createdAt }): EpkWaiting => ({
					epk: { rkey: epk.rkey, title: epk.record.title },
					requester,
					createdAt
				}))
			)
		}))
	};
};
