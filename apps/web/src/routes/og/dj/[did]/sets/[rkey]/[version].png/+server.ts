import { error, redirect } from '@sveltejs/kit';
import SetCard from '#lib/og/cards/SetCard.svelte';
import { performerAvatar } from '#lib/server/og/cards.ts';
import { cardPaths } from '#lib/server/og/paths.ts';
import { renderWithLoop } from '#lib/server/og/loops.ts';
import { cards, sendToSiteCard } from '#lib/server/og/serve.ts';
import { setCard } from '#lib/server/og/set-card.ts';
import { hideTakenDown } from '#lib/server/active-accounts.ts';
import { hideInactiveAccount, personName } from '#lib/server/profile-page.ts';
import type { RequestHandler } from './$types';

/**
 * A set's link-preview card, at the version a hash of what it shows names (set-card.ts). An old version is sent on to
 * the current card.
 */
export const GET: RequestHandler = async ({ params, locals }) => {
	const { app, log } = locals;

	await hideInactiveAccount(app, params.did);
	const set = await app.recordings.set(params.did, params.rkey);

	if (!set) error(404, 'Not found');
	await hideTakenDown(app, set.uri, 'Not found', null);
	const { profile, name } = await personName(app, await app.accounts.view(params.did));
	const { props, version } = setCard(set, name, profile);
	const path = cardPaths.set(params.did, params.rkey, version);

	if (params.version !== version) redirect(302, path);

	if (locals.flags.pauseOgCards) return cards.kept(path) ?? sendToSiteCard(log, path);

	return cards.respond(log, path, async (drawing) =>
		renderWithLoop(locals, { card: path, did: params.did, drawing }, SetCard, {
			...props,
			avatar:
				profile &&
				(await performerAvatar(app.core, { repo: params.did, basics: profile.record.basics }, 56, drawing, log))
		})
	);
};
