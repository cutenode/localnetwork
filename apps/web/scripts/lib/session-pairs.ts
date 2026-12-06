/** An account and its password, as a one-off script signs in with them. */
type SessionPair = { identifier: string; password: string };

/** A DID, whose own colons come before the one that ends it, or a handle up to its first colon. */
const PAIR = /^(did:[^:]+:[^:]+|(?!did:)[^:]+):(.+)$/;

/** The accounts `value` names, as `identifier:password,…`, by handle or DID. Throws for one without both. */
export const sessionPairs = (value: string): SessionPair[] =>
	value
		.split(',')
		.filter(Boolean)
		.map((pair) => {
			const [, identifier, password] = PAIR.exec(pair) ?? [];

			// Never the pair itself, which could hold a password.
			if (!identifier || !password) throw new Error('Write each account as handle:password or did:password');

			return { identifier, password };
		});
