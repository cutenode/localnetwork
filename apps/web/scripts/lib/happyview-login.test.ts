import { describe, expect, it } from 'vitest';
import { silentLogger } from '../../src/lib/server/logger.ts';
import { adminLogin } from './happyview-login.ts';

const HAPPYVIEW = 'http://happyview.test';

const HANDLE = 'bnb.example.com';

const DID = 'did:plc:abcdefghijklmnopqrstuvwx';

const PDS = 'https://pds.example.com';

/**
 * The network a sign-in crosses, answered in memory: DNS over HTTPS and the DID document for the handle, its PDS's
 * authorization server, and HappyView's OAuth and admin endpoints. Remembers each request, and refuses a token
 * exchange or sign-in the account didn't approve.
 */
function network() {
	const requests: Request[] = [];

	const routes = {
		'https://dns.google/resolve': () =>
			Response.json({ Status: 0, Answer: [{ name: `_atproto.${HANDLE}`, type: 16, TTL: 300, data: `"did=${DID}"` }] }),
		[`https://${HANDLE}/.well-known/atproto-did`]: () =>
			new Response(DID, { headers: { 'content-type': 'text/plain' } }),
		[`https://plc.directory/${DID}`]: () =>
			Response.json({
				'@context': ['https://www.w3.org/ns/did/v1'],
				id: DID,
				alsoKnownAs: [`at://${HANDLE}`],
				service: [{ id: '#atproto_pds', type: 'AtprotoPersonalDataServer', serviceEndpoint: PDS }]
			}),
		[`${PDS}/.well-known/oauth-protected-resource`]: () => Response.json({ authorization_servers: [PDS] }),
		[`${PDS}/.well-known/oauth-authorization-server`]: () =>
			Response.json({
				issuer: PDS,
				authorization_endpoint: `${PDS}/oauth/authorize`,
				token_endpoint: `${PDS}/oauth/token`
			}),
		[`${HAPPYVIEW}/oauth/dpop-keys`]: async () => {
			const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);

			return Response.json({
				provision_id: 'provision-1',
				dpop_key: await crypto.subtle.exportKey('jwk', pair.privateKey)
			});
		},
		[`${PDS}/oauth/token`]: async (request) => {
			const form = new URLSearchParams(await request.text());

			return form.get('code') === 'approved'
				? Response.json({
						access_token: 'session-token',
						refresh_token: 'refresh',
						scope: 'atproto rpc:dev.happyview.admin.manage?aud=*'
					})
				: Response.json({ error: 'invalid_grant' }, { status: 400 });
		},
		[`${HAPPYVIEW}/oauth/sessions`]: () =>
			Response.json({ session_id: 'session-1', did: DID, scopes: ['atproto', 'rpc:dev.happyview.admin.manage?aud=*'] }),
		[`${HAPPYVIEW}/oauth/sessions/${DID}`]: () => new Response(null, { status: 204 }),
		[`${HAPPYVIEW}/admin/scripts`]: () => Response.json([])
	} satisfies Record<string, (request: Request) => Promise<Response> | Response>;

	const route = new Map(Object.entries(routes));

	const fetch: typeof globalThis.fetch = async (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		requests.push(request.clone());

		return (
			route.get(`${url.origin}${decodeURIComponent(url.pathname)}`)?.(request) ?? new Response(null, { status: 404 })
		);
	};

	return { requests, fetch };
}

/**
 * A browser that follows the sign-in page straight back to the run's loopback redirect, as the PDS sends it once the
 * account approves (`code=approved`) or declines, after a stray request for the favicon.
 */
function browser(answer: Record<string, string>) {
	const visits: { authorize: URL; favicon: number; status: number; page: string }[] = [];
	let done: Promise<void> = Promise.resolve();

	const open = (authorize: URL) => {
		const redirect = new URL(authorize.searchParams.get('redirect_uri') ?? '');

		done = (async () => {
			const favicon = (await globalThis.fetch(new URL('/favicon.ico', redirect))).status;
			const back = new URL(redirect);

			for (const [key, value] of Object.entries({ state: authorize.searchParams.get('state') ?? '', ...answer }))
				back.searchParams.set(key, value);

			const response = await globalThis.fetch(back);
			visits.push({ authorize, favicon, status: response.status, page: await response.text() });
		})();
	};

	return { open, visits, done: () => done };
}

describe('adminLogin', () => {
	it('signs admin calls with HPY_HV_API_KEY when it is set, and opens no browser', async () => {
		const hv = network();
		const { open, visits } = browser({ code: 'approved' });

		const { client, signOut } = await adminLogin(HAPPYVIEW, {
			env: { HPY_HV_API_KEY: 'hv_key' },
			open,
			logger: silentLogger,
			fetch: hv.fetch
		});

		await client.scripts();
		await signOut();

		expect(hv.requests.map((request) => [request.url, request.headers.get('authorization')])).toEqual([
			[`${HAPPYVIEW}/admin/scripts`, 'Bearer hv_key']
		]);
		expect(visits).toEqual([]);
	});

	it("signs in through the browser with HappyView's hpy client and a loopback redirect, signs admin calls with the session, and revokes it at the end", async () => {
		const hv = network();
		const chrome = browser({ code: 'approved' });
		const asked: string[] = [];

		const { client, signOut } = await adminLogin(HAPPYVIEW, {
			env: {},
			ask: async (question) => {
				asked.push(question);

				return ` ${HANDLE}\n`;
			},
			open: chrome.open,
			logger: silentLogger,
			fetch: hv.fetch
		});

		await chrome.done();
		await client.scripts();
		await signOut();

		const [visit] = chrome.visits;
		const redirect = visit.authorize.searchParams.get('redirect_uri') ?? '';

		expect(asked).toEqual(['HappyView admin handle: ']);
		expect(Object.fromEntries(visit.authorize.searchParams)).toMatchObject({
			client_id: 'https://happyproto.at/oauth/hpy-cli/client-metadata.json',
			scope: 'atproto include:dev.happyview.adminFull',
			login_hint: HANDLE
		});
		expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);
		expect(visit).toMatchObject({ favicon: 404, status: 200, page: 'Signed in to HappyView. You can close this tab.' });

		const provision = hv.requests.find((request) => request.url === `${HAPPYVIEW}/oauth/dpop-keys`);
		const token = hv.requests.find((request) => request.url === `${PDS}/oauth/token`);
		const admin = hv.requests.find((request) => request.url === `${HAPPYVIEW}/admin/scripts`);
		const revoke = hv.requests.find((request) => request.url === `${HAPPYVIEW}/oauth/sessions/${DID}`);

		expect(provision?.headers.get('x-client-key')).toBe('hvc_hpy');
		expect(new URLSearchParams(await token?.text()).get('redirect_uri')).toBe(redirect);
		expect([admin?.headers.get('authorization'), admin?.headers.get('x-client-key')]).toEqual([
			'DPoP session-token',
			'hvc_hpy'
		]);
		expect(admin?.headers.get('dpop')).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
		expect(revoke?.method).toBe('DELETE');
	});

	it('takes another client from HPY_HV_CLIENT_KEY and HPY_HV_OAUTH_CLIENT_ID, and the handle from the option', async () => {
		const hv = network();
		const chrome = browser({ code: 'approved' });

		await adminLogin(HAPPYVIEW, {
			handle: HANDLE,
			env: { HPY_HV_CLIENT_KEY: 'hvc_ours', HPY_HV_OAUTH_CLIENT_ID: 'https://example.com/client-metadata.json' },
			ask: () => Promise.reject(new Error('asked')),
			open: chrome.open,
			logger: silentLogger,
			fetch: hv.fetch
		});
		await chrome.done();

		expect(chrome.visits[0].authorize.searchParams.get('client_id')).toBe('https://example.com/client-metadata.json');
		expect(
			hv.requests.find((request) => request.url === `${HAPPYVIEW}/oauth/dpop-keys`)?.headers.get('x-client-key')
		).toBe('hvc_ours');
	});

	it('fails, and tells the browser, when the account declines', async () => {
		const hv = network();
		const chrome = browser({ error: 'access_denied', error_description: 'The user declined' });

		await expect(
			adminLogin(HAPPYVIEW, { handle: HANDLE, env: {}, open: chrome.open, logger: silentLogger, fetch: hv.fetch })
		).rejects.toThrow(/declined/);
		await chrome.done();

		expect(chrome.visits[0]).toMatchObject({ status: 400, page: 'HappyView sign-in failed. See the terminal.' });
		expect(hv.requests.map((request) => request.url)).not.toContain(`${PDS}/oauth/token`);
	});
});
