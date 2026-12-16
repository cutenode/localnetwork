/** What a PDS answers to a POST without writing a record. */
const SIGNING_IN = new Set(['com.atproto.server.createSession', 'com.atproto.server.refreshSession']);

/** `send`, for a run that must not write: anything that could change a repo or a space is refused before it's sent. */
export const readOnlyFetch =
	(send: typeof globalThis.fetch): typeof globalThis.fetch =>
	async (input, init) => {
		const { pathname } = new URL(input instanceof Request ? input.url : input);
		const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
		const nsid = pathname.replace('/xrpc/', '');

		if (method.toUpperCase() !== 'GET' && !SIGNING_IN.has(nsid))
			throw new Error(`a dry run writes nothing, so ${nsid} wasn't sent`);

		return send(input, init);
	};
