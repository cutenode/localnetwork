import { error, type RequestEvent } from '@sveltejs/kit';
import type { Mix } from '#lib/types.ts';
import { UserError } from './core';
import { cacheBriefly } from './http';
import { listed, mixMeta } from './meta';
import { byDid } from './meta-records';
import { performerPage, type ShownPerformer } from './shown-performer';
import { mixRecording } from './structured-data';

/** The mix an address's `param` counts to among `mixes`, from 1, with its position; undefined for none. */
export function nthMix(mixes: Mix[] | undefined, param: string): { mix: Mix; n: number } | undefined {
	const n = Number(param);
	const mix = Number.isInteger(n) && n >= 1 ? mixes?.[n - 1] : undefined;

	return mix && { mix, n };
}

/**
 * A mix's tracklist page (a locallibrary mix report), the `param`th mix of the performer whose page is `href`, found as
 * that page finds them.
 */
export async function loadMixPage(
	event: Pick<RequestEvent, 'locals' | 'setHeaders'>,
	shown: ShownPerformer,
	href: string,
	param: string,
	/** What the viewer can change on the performer's page (its pageContext), who then gets this one uncached. */
	can: readonly string[] = []
) {
	const { locals } = event;
	const { app } = locals;
	const found = nthMix(shown.performer.mixes, param);

	if (!found?.mix.tracklist) error(404, 'This mix has no tracklist');
	const { mix, n } = found;

	try {
		const report = await app.tracklists.published(found.mix.tracklist, shown.repo);

		// The layout's data is in the page, and a signed-in visitor's viewer and flags are theirs alone. The people who can
		// change the performer's page, and staff, get it uncached.
		cacheBriefly(event, 300, can);

		return {
			performer: { name: shown.name, href, avatarUrl: shown.avatarUrl },
			mix: { title: mix.title, url: mix.url, set: mix.set },
			// Streamed, so the report shows while the directory looks up the set.
			sets: mix.set ? app.sets.linked([mix.set]) : undefined,
			// What the player plays, streamed too: the mix's or its linked set's recording may be read from the DJ's PDS.
			source: app.recordings.forMix(mix, locals.flags),
			n,
			report,
			meta: await listed(locals, mixMeta(app.config.publicUrl, shown, href, mix, n, report.plays.length), {
				// The mix lives in the performer's record, which takes this page down with it.
				records: () => ({
					canonical: byDid([shown.uri]),
					alternate: byDid([mix.set?.uri]),
					author: byDid([`at://${shown.ref.did}`])
				}),
				jsonLd: mixRecording(performerPage(shown, href), mix, report)
			})
		};
	} catch (cause) {
		if (cause instanceof UserError) error(cause.status, cause.message);
		throw cause;
	}
}
