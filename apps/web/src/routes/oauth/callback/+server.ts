import { isRedirect, redirect } from '@sveltejs/kit';
import { Agent } from '@atproto/api';
import { z } from 'zod';
import { SPACE_KINDS } from '#lib/capabilities.ts';
import { grantsPublicRecords, grantsSpaces } from '#lib/server/atproto/oauth.ts';
import { AgentRepoClient } from '#lib/server/atproto/repo-client.ts';
import { SESSION_COOKIE } from '#lib/server/auth/session.ts';
import { safeNext, withQuery } from '#lib/server/http.ts';
import type { RequestHandler } from './$types';

/**
 * The app state the login action passes through `authorize`, and what the sign-in was for when it asked for more. A
 * member signing in as a group (dashboard/groups/connect) passes the group, its kind and who they are.
 */
const loginState = z.object({
	next: z.string().optional(),
	intent: z.enum(['email']).optional(),
	group: z.object({ did: z.string(), kind: z.enum(SPACE_KINDS), by: z.string() }).optional()
});

/** The app state from `authorize`, or undefined when there's none or it doesn't parse. */
function parseState(state: string | null | undefined) {
	try {
		return loginState.safeParse(JSON.parse(state ?? '{}')).data;
	} catch {
		return undefined;
	}
}

export const GET: RequestHandler = async ({ url, locals, cookies, request }) => {
	const { app, log } = locals;

	const failure = url.searchParams.get('error');

	if (failure) {
		const started = parseState(await app.oauth.failedState(url.searchParams));

		// Turning email on, they declined sharing the address and are still signed in, so they go back to say so.
		if (failure === 'access_denied' && started?.intent === 'email') {
			redirect(303, withQuery('/dashboard/account/notifications', { email: 'declined' }));
		}

		// Signing in as a group, the member is still signed in as themselves, so they go back to where they started.
		if (started?.group) {
			redirect(303, withQuery(safeNext(started.next), { group: failure === 'access_denied' ? 'declined' : 'failed' }));
		}

		redirect(303, `/login?error=${failure === 'access_denied' ? 'denied' : 'login'}`);
	}

	let did: string;
	let next = '/dashboard';

	try {
		const { session, state, scope } = await app.oauth.callback(url.searchParams);
		did = session.did;
		const parsed = parseState(state);
		const intent = parsed?.intent;
		next = safeNext(parsed?.next);

		if (parsed?.group) {
			const { viewer } = locals;
			const asked = parsed.group;

			// The session is the group's, kept for Local Network, not a sign-in: the member stays signed in as themselves.
			// One for another group than asked, or finished by someone else than who started it, isn't kept.
			if (!viewer || viewer.did !== asked.by || did !== asked.did) {
				log.warn('a sign-in as a group came back for another group or person', { did, asked: asked.did });
				await app.oauth.revoke(did);
				redirect(303, withQuery(next, { group: 'failed' }));
			}

			await app.groups.connect({ group: did, kind: asked.kind, actor: viewer, scope });
			redirect(303, withQuery(next, { group: 'connected' }));
		}

		// Only a grant of every space write the app asks for lets it write there as the user. Anything less (no
		// spaces support, or scopes the user declined) falls back to the root account writing on their behalf.
		const spacesCapable = grantsSpaces(scope, did, app.rootDid);
		const identity = await app.identity.resolve(did).catch(() => null);
		await app.accounts.recordLogin({
			did,
			handle: identity?.handle ?? null,
			pdsUrl: identity?.pds ?? null,
			grantedScope: scope,
			spacesCapable,
			publicWrites: grantsPublicRecords(scope, did, app.rootDid)
		});

		const email = await app.notificationChannels.onSignIn({
			did,
			scope,
			optIn: intent === 'email',
			session: async () => (await new Agent(session).com.atproto.server.getSession()).data
		});

		if (email === 'declined' || email === 'limited') next = withQuery(next, { email });
		const previous = cookies.get(SESSION_COOKIE);

		if (previous) await app.sessions.destroy(previous);
		const token = await app.sessions.create(did, request.headers.get('user-agent'));
		cookies.set(SESSION_COOKIE, token, {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: app.config.publicUrl.startsWith('https:'),
			maxAge: app.sessions.maxAgeSeconds
		});
		const roles = await app.staff.roles(did);
		await app.audit.record(
			{
				actor: did,
				actorRole: roles.includes('admin') ? 'admin' : roles.length ? 'moderator' : 'member',
				action: 'auth.login',
				subject: did,
				subjectKind: 'account',
				summary: `Signed in${identity?.handle ? ` as @${identity.handle}` : ''}`,
				details: { spacesCapable, pds: identity?.pds }
			},
			{ actorClient: spacesCapable ? new AgentRepoClient(did, new Agent(session)) : null }
		);
	} catch (error) {
		if (isRedirect(error)) throw error;
		log.warn('OAuth callback failed', { err: error });
		redirect(303, '/login?error=login');
	}

	redirect(303, next);
};
