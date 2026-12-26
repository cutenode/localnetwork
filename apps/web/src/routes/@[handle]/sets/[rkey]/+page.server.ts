import { error } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { unlessOffline } from '#lib/server/happyview/offline.ts';
import { clientIp, keptSearch } from '#lib/server/http.ts';
import { listed, setMeta } from '#lib/server/meta.ts';
import { setRecords } from '#lib/server/meta-records.ts';
import { hideTakenDown } from '#lib/server/active-accounts.ts';
import { pageAccount, personName } from '#lib/server/profile-page.ts';
import { setPlaylist } from '#lib/server/structured-data.ts';
import type { PageServerLoad } from './$types';

/**
 * One of a DJ's sets, under their address. The event it names and the mixes on their profile that record it are
 * streamed, since both are separate lookups.
 */
export const load: PageServerLoad = async (event) => {
	const { params, locals } = event;
	const { app, log } = locals;

	const account = await pageAccount(
		locals,
		params.handle,
		`/sets/${params.rkey}${keptSearch(event.url)}`,
		clientIp(event)
	);

	const set = await app.recordings.set(account.did, params.rkey);

	if (!set) error(404, 'No set here');
	await hideTakenDown(app, set.uri, 'No set here', locals.viewer);
	const { profile, name } = await personName(app, account);
	const avatarUrl = profile?.avatarUrl ?? null;

	return {
		account,
		name,
		avatarUrl,
		set,
		event: set.event ? app.shows.eventName(set.event) : null,
		mixes: unlessOffline(log, async () =>
			(profile?.record.performer?.mixes ?? []).flatMap((mix) =>
				mix.set?.uri === set.uri
					? [{ title: mix.title, url: mix.url, performer: { name, href: profileHref(account) } }]
					: []
			)
		),
		meta: await listed(locals, setMeta(app.config.publicUrl, account, { name, profile }, set), {
			records: () => setRecords(set.uri, account.did),
			jsonLd: setPlaylist(set, { name, path: profileHref(account) })
		})
	};
};
