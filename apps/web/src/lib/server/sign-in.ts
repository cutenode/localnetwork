import { isValidHandle } from '@atproto/syntax';
import hostList from '#lib/hosts.json' with { type: 'json' };
import type { AccountHost } from '#lib/types.ts';
import { isLoopback } from './atproto/oauth';
import type { Config } from './config';
import type { Logger } from './logger';

const HOSTS: AccountHost[] = hostList.hosts;

/**
 * The hosts "Make an account" offers (hosts.json). On a dev network its own PDS comes first, since an account made
 * anywhere else lives in the real PLC directory, which the dev network doesn't read.
 */
export function accountHosts(config: Pick<Config, 'dev' | 'root'>): AccountHost[] {
	const service = config.root.service;

	if (!config.dev || !service || !isLoopback(service)) return HOSTS;

	const local = { name: 'This dev network', domain: 'test', service, country: 'your computer' };

	return [local, ...HOSTS];
}

/**
 * Why someone was sent to sign in, from where they go after (`next`), finishing "Sign in … to <purpose>." Null when
 * the page they came from doesn't say. The inquiry form is about booking the performer it names, by the name
 * `performerName` gives (none for one that isn't public). A profile's Follow button names the handle in its address,
 * which says who without looking anyone up.
 */
export async function signInPurpose(
	next: string,
	deps: { performerName: (uri: string) => Promise<string | null>; log: Logger }
): Promise<string | null> {
	const url = new URL(next, 'http://same.site');

	if (url.pathname === '/shows' && url.searchParams.get('view') === 'following') return 'see shows from DJs you follow';

	const handle = url.hash === '#follow' ? url.pathname.match(/^\/@([^/]+)$/)?.[1] : undefined;

	if (handle) return isValidHandle(handle) ? `follow @${handle}` : null;

	const performer = url.pathname === '/dashboard/bookings/new' ? url.searchParams.get('performer') : null;

	if (!performer) return null;

	try {
		const name = await deps.performerName(performer);

		return name && `book ${name}`;
	} catch (error) {
		deps.log.debug('could not name the performer behind a sign-in', { err: error, performer });

		return null;
	}
}
