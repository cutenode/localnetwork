import { redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { SPACE_KINDS } from '#lib/capabilities.ts';
import { ForbiddenError } from '#lib/server/core.ts';
import { requireFlag, requireViewer, safeNext, withQuery } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

const connectForm = z.object({ group: z.string().trim().min(1), kind: z.enum(SPACE_KINDS) });

/** Where to come back to, read apart from the rest so a form that doesn't parse still goes back there. */
const nextField = z.object({ next: z.string().optional() }).catch({});

/**
 * Starts a member's sign-in as a group, a handle or DID, at the group's host, for Local Network's shared session with
 * it. The callback keeps the session for the group (`group` in its state) and leaves the member signed in as themselves.
 */
export const POST: RequestHandler = async ({ request, locals, url }) => {
	const viewer = requireViewer(locals, url);
	requireFlag(locals, 'atmosphereGroups');
	const form = await request.formData();
	const fields = Object.fromEntries(form);
	const next = safeNext(nextField.parse(fields).next);
	const parsed = connectForm.safeParse(fields);

	if (!parsed.success) redirect(303, withQuery(next, { group: 'invalid' }));

	let authorizeUrl: URL;

	try {
		const did = await locals.app.identity.resolveIdentifier(parsed.data.group);
		await locals.app.groups.assertMayConnect(viewer, did, parsed.data.kind);
		const group = { did, kind: parsed.data.kind, by: viewer.did };
		authorizeUrl = await locals.app.oauth.authorizeGroup(did, JSON.stringify({ next, group }));
	} catch (error) {
		locals.log.info('could not start signing in as a group', { err: error, group: parsed.data.group });
		redirect(303, withQuery(next, { group: error instanceof ForbiddenError ? 'forbidden' : 'unreachable' }));
	}

	redirect(303, authorizeUrl, { external: true });
};
