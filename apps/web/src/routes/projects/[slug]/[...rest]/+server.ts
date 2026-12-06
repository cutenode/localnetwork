import { isValidRecordKey } from '@atproto/syntax';
import { error, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { profileHref } from '#lib/format.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { parsePerformerUri } from '#lib/server/performer-uri.ts';
import type { RequestHandler } from './$types';

/** The root's public record of where an old project page went (`computer.localnetwork.performer.formerly`). */
const formerlyRecord = z.object({ project: z.string(), performer: z.string() });

/**
 * An old project page, or a page under it: projects became performers before launch, and the root keeps a public
 * record, keyed by the old address, of the performer each became. Sends it on (308, keeping the query) to the DJ's
 * profile, and an old press kit link to the DJ's press kit of the same key; anything else is a 404.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const { app } = locals;

	const found = isValidRecordKey(params.slug)
		? await app.indexedRepo.getRecord(app.rootDid, COLLECTION.performerFormerly, params.slug)
		: null;

	const record = formerlyRecord.safeParse(found?.value).data;
	const ref = record && parsePerformerUri(app.rootDid, record.performer);

	if (ref?.kind === 'dj') {
		const kit = /^press-kits\/([^/]+)$/.exec(params.rest)?.[1];
		const under = kit && isValidRecordKey(kit) ? `/press-kits/${kit}` : '';

		redirect(308, `${profileHref(await app.accounts.view(ref.did))}${under}${url.search}`);
	}

	if (record) locals.log.warn('an old project page names no performer the site knows', { slug: params.slug, record });

	error(404, 'Not found');
};
