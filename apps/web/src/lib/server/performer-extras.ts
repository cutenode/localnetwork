import { epkCard, kitLinks } from '#lib/epk.ts';
import type { PerformerTeam } from '#lib/types.ts';
import { unlessOffline } from './happyview/offline';

/**
 * What a DJ's profile streams in beside its own sections: their published press kits as cards under their page, and
 * their next shows. Each is null while the directory is offline.
 */
export function performerExtras(locals: App.Locals, team: Promise<PerformerTeam>) {
	const { app, log } = locals;

	return {
		pressKits: unlessOffline(log, async () => {
			const found = await team;
			const links = kitLinks(found.href);

			return (await app.epks.forTeam(found)).map((epk) => epkCard(epk, links.view(epk.rkey)));
		}),
		shows: unlessOffline(log, async () => app.shows.forPerformer((await team).uri))
	};
}
