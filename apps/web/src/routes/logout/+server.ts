import { redirect } from '@sveltejs/kit';
import { SIGNED_OUT_COOKIE } from '#lib/signed-out-drafts.ts';
import { SESSION_COOKIE } from '#lib/server/auth/session.ts';
import type { RequestHandler } from './$types';

/** Ends this browser's session, or with `?everywhere` every session of the account, this one included. */
export const POST: RequestHandler = async ({ locals, cookies, url }) => {
	const { app, viewer, sessionToken } = locals;
	const everywhere = url.searchParams.has('everywhere');

	if (viewer) {
		// Write the audit entry (both copies) before the OAuth session is revoked.
		const recorded = app.audit.record(
			{
				actor: viewer.did,
				actorRole: viewer.isAdmin ? 'admin' : viewer.isStaff ? 'moderator' : 'member',
				action: 'auth.logout',
				subject: viewer.did,
				subjectKind: 'account',
				summary: everywhere ? 'Signed out everywhere' : 'Signed out'
			},
			{ awaitDelivery: true }
		);

		await Promise.race([recorded, new Promise((resolve) => setTimeout(resolve, 5_000))]);
		await app.oauth.revoke(viewer.did);
		// The next page this browser loads drops the account's form drafts. Its scripts read it, and it holds only DIDs.
		cookies.set(SIGNED_OUT_COOKIE, [cookies.get(SIGNED_OUT_COOKIE), viewer.did].filter(Boolean).join(' '), {
			path: '/',
			httpOnly: false,
			sameSite: 'lax',
			secure: app.config.publicUrl.startsWith('https:'),
			maxAge: 365 * 86_400
		});
	}

	if (viewer && everywhere) await app.sessions.destroyAll(viewer.did);
	else await app.sessions.destroy(sessionToken);
	cookies.delete(SESSION_COOKIE, { path: '/' });
	redirect(303, '/');
};
