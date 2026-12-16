import { expect, it } from 'vitest';
import { callRoute } from '#lib/testing/route-event.ts';
import { GET } from './+server.ts';

/** The public half of a signing key, as a PDS fetches it. */
const jwks = { keys: [{ kty: 'EC', crv: 'P-256', x: 'x', y: 'y', kid: 'web-1' }] };

it('serves the public signing key, cached for ten minutes', async () => {
	const response = await callRoute(GET, { app: { oauth: { jwks } }, url: '/oauth/jwks.json' });

	expect(response.headers.get('cache-control')).toBe('public, max-age=600');
	expect(await response.json()).toEqual(jwks);
});
