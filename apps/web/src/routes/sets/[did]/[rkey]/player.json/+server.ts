import { error, json } from '@sveltejs/kit';
import { hideTakenDown } from '#lib/server/active-accounts.ts';
import { hideInactiveAccount } from '#lib/server/profile-page.ts';
import type { RequestHandler } from './$types';

/** What a set plays, asked for when someone presses Play on it (see RecordingService). */
export const GET: RequestHandler = async ({ params, locals }) => {
	const { app, log } = locals;
	await hideInactiveAccount(locals.app, params.did);
	const set = await app.recordings.set(params.did, params.rkey);

	if (!set) error(404, 'No set here');
	await hideTakenDown(app, set.uri, 'No set here', null);
	const source = await app.recordings.source(set, locals.flags);
	log.debug('set player source', {
		set: set.uri,
		source: source && (source.kind === 'audio' ? source.from : source.platform)
	});

	return json({ source }, { headers: { 'cache-control': 'public, max-age=60' } });
};
