import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** The public key a PDS checks the client's signed token requests against, named by the metadata's jwks_uri. */
export const GET: RequestHandler = ({ locals }) =>
	json(locals.app.oauth.jwks, { headers: { 'cache-control': 'public, max-age=600' } });
