import { error, redirect } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { cacheBriefly, keptSearch, requireFlag } from '#lib/server/http.ts';
import { pageMeta } from '#lib/server/meta.ts';
import { unclaimedDjClaimPath, unclaimedDjPath } from '#lib/space-paths.ts';
import type { PageServerLoad } from './$types';

/**
 * `/dj/<key>/<name>`: the page of a DJ a lineup names before they have a profile, behind `spacePages` like the lineups
 * that link here. The key finds them and the name is only there to read, so any other name, or none, is sent on to the
 * current one. Once they claim it, it's their profile's page instead. They can't be booked here, and everyone gets the
 * way to claim it (LOC-300), signed-out visitors through sign-in.
 */
export const load: PageServerLoad = async (event) => {
	const { locals, params, url } = event;

	requireFlag(locals, 'spacePages');
	const { app, viewer } = locals;
	const dj = await app.unclaimedDjs.byRkey(params.rkey);

	if (!dj) error(404, 'Not found');

	if (dj.claimedBy) redirect(308, profileHref(await app.accounts.view(dj.claimedBy)));
	const path = unclaimedDjPath(dj.rkey, dj.name);

	if (url.pathname !== path) redirect(308, `${path}${keptSearch(url)}`);
	cacheBriefly(event, 60);
	const claim = unclaimedDjClaimPath(dj.rkey);

	return {
		dj: { name: dj.name, links: dj.links },
		claimHref: viewer ? claim : `/login?next=${encodeURIComponent(claim)}`,
		meta: pageMeta(app.config.publicUrl, {
			title: dj.name,
			description: `${dj.name} plays on lineups on Local Network, and hasn't claimed this page yet.`,
			path,
			// Nobody has said who this is yet, so search engines wait for their profile.
			noindex: true
		})
	};
};
