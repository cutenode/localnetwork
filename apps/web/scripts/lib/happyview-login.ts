import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { type HappyViewSession, HappyViewNodeClient, MemoryStorage } from '@happyview/oauth-client-node';
import { HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { createLogger, type Logger } from '../../src/lib/server/logger.ts';

/**
 * HappyView's built-in client for hpy, which every instance seeds at boot and publishes in `/config`, so signing in
 * needs no client registered in the dashboard. It's a public client: the key is no secret. HPY_HV_CLIENT_KEY and
 * HPY_HV_OAUTH_CLIENT_ID point at another one, as they do for `hpy happyview login`.
 * https://github.com/gamesgamesgamesgamesgames/happyview/blob/beta/src/auth/cli_client.rs
 */
const CLI_CLIENT = {
	key: 'hvc_hpy',
	id: 'https://happyproto.at/oauth/hpy-cli/client-metadata.json'
};

/** HappyView's admin API takes a session only when the account approved its admin permission set at sign-in. */
const ADMIN_SCOPE = 'atproto include:dev.happyview.adminFull';

/** A loopback redirect path the client's metadata lists; RFC 8252 lets the port vary. */
const CALLBACK_PATH = '/oauth/callback';

/** A HappyView client for the admin API, and how to end its sign-in when the run is done. */
export type AdminLogin = { client: HappyViewClient; signOut: () => Promise<void> };

export type AdminLoginOptions = {
	/** The account to sign in as. Asked for when unset. */
	handle?: string;
	env?: Record<string, string | undefined>;
	ask?: (question: string) => Promise<string>;
	/** Shows the sign-in page, which redirects to this run's loopback server. */
	open?: (url: URL) => void;
	logger?: Logger;
	fetch?: typeof globalThis.fetch;
};

async function askTerminal(question: string): Promise<string> {
	if (!process.stdin.isTTY) throw new Error('Pass --handle, or set HPY_HV_API_KEY, to run without a terminal');

	const terminal = createInterface({ input: process.stdin, output: process.stdout });

	try {
		return await terminal.question(question);
	} finally {
		terminal.close();
	}
}

function openInBrowser(url: URL): void {
	console.log(`Sign in to HappyView in your browser. If it doesn't open, go to:\n  ${url.href}`);
	execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href], () => undefined);
}

/** The first request to the callback path on `server`, with its response left open for the outcome. */
async function nextCallback(server: ReturnType<typeof createServer>, origin: string) {
	return new Promise<{ params: URLSearchParams; response: ServerResponse }>((resolve) => {
		server.on('request', (request, response) => {
			const requested = new URL(request.url ?? '/', origin);

			if (requested.pathname !== CALLBACK_PATH) {
				response.writeHead(404).end();

				return;
			}

			resolve({ params: requested.searchParams, response });
		});
	});
}

/**
 * Signs in to the HappyView at `url` through the browser, with a loopback redirect to a server on 127.0.0.1 that
 * lives only until the redirect arrives. The session stays in memory, so nothing outlives the run.
 */
async function browserSession(
	url: string,
	options: AdminLoginOptions & Required<Pick<AdminLoginOptions, 'env' | 'ask' | 'open' | 'logger'>>
) {
	const { env, logger } = options;
	const server = createServer();
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');

	// SAFETY: a server listening on a TCP port reports an AddressInfo.
	const { port } = server.address() as AddressInfo;
	const origin = `http://127.0.0.1:${port}`;

	try {
		const oauth = new HappyViewNodeClient({
			instanceUrl: url,
			clientId: env.HPY_HV_OAUTH_CLIENT_ID || CLI_CLIENT.id,
			clientKey: env.HPY_HV_CLIENT_KEY || CLI_CLIENT.key,
			redirectUri: `${origin}${CALLBACK_PATH}`,
			scopes: ADMIN_SCOPE,
			storage: new MemoryStorage(),
			fetch: options.fetch
		});

		const handle = options.handle || (await options.ask('HappyView admin handle: ')).trim();
		const callback = nextCallback(server, origin);
		options.open(await oauth.authorize(handle));
		logger.debug('waiting for the HappyView sign-in', { handle, redirect: `${origin}${CALLBACK_PATH}` });

		const { params, response } = await callback;
		response.setHeader('connection', 'close');

		try {
			const { session } = await oauth.callback(params);
			response.end('Signed in to HappyView. You can close this tab.');
			logger.info('signed in to HappyView', { did: session.did, scopes: session.scopes.join(' ') });

			return session;
		} catch (error) {
			response.writeHead(400).end('HappyView sign-in failed. See the terminal.');
			throw error;
		}
	} finally {
		server.close();
	}
}

/**
 * How the manual HappyView scripts reach its admin API: with HPY_HV_API_KEY when it's set, as in CI, where nobody can
 * sign in, or else signed in through the browser as an admin, whose dashboard permissions HappyView then checks.
 * `hpy` needs nothing from here: without the key it uses the session `hpy happyview login` saved.
 */
export async function adminLogin(url: string, options: AdminLoginOptions = {}): Promise<AdminLogin> {
	const env = options.env ?? process.env;
	const apiKey = env.HPY_HV_API_KEY;

	if (apiKey) return { client: new HappyViewClient({ url, apiKey, fetch: options.fetch }), signOut: async () => {} };

	const logger =
		options.logger ?? createLogger({ level: env.LOG_LEVEL ?? 'info', pretty: env.NODE_ENV !== 'production' });

	const session: HappyViewSession = await browserSession(url, {
		...options,
		env,
		logger,
		ask: options.ask ?? askTerminal,
		open: options.open ?? openInBrowser
	});

	return { client: new HappyViewClient({ url, session, fetch: options.fetch }), signOut: () => session.signOut() };
}
