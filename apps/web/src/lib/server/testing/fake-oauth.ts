import { type OptionalScope, OptionalScopeUnsupported, type SignedInAccount } from '../atproto/oauth';

/** A started authorization, as the stand-in PDS saw it. */
type Started = { identifier: string; state: string; account?: SignedInAccount; optional?: OptionalScope };

/** Where FakeOAuth sends someone to approve a request. */
const AUTHORIZE_URL = 'https://pds.test/oauth/authorize?request_uri=urn:request:1';

/**
 * A stand-in authorization server for sign-in and for the forms that ask for an optional scope (the bug report and
 * email notifications): `up`, refusing every optional scope (`refusesOptional`), or unreachable (`down`).
 */
export class FakeOAuth {
	readonly started: Started[] = [];

	constructor(private readonly server: 'up' | 'refusesOptional' | 'down' = 'up') {}

	async authorize(
		identifier: string,
		state: string,
		options: { account?: SignedInAccount; optional?: OptionalScope } = {}
	): Promise<URL> {
		if (this.server === 'down') throw new Error('fetch failed');

		if (this.server === 'refusesOptional' && options.optional) throw new OptionalScopeUnsupported(options.optional);
		this.started.push({ identifier, state, ...options });

		return new URL(AUTHORIZE_URL);
	}
}
