import { randomUUID } from 'node:crypto';
import { redirect } from '@sveltejs/kit';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { type App, getApp } from '#lib/server/app.ts';
import { HappyViewError } from '#lib/server/happyview/client.ts';
import { SESSION_COOKIE } from '#lib/server/auth/session.ts';
import { gzipped } from '#lib/server/compress.ts';
import { PREVIEW_COOKIE } from '#lib/server/flags/preview.ts';
import { COLOR_SCHEME_COOKIE, colorScheme } from '@localnetwork/ui/color-scheme.ts';
import { CRAWLER_HEAD, withCrawlerHead } from '#lib/server/crawler-head.ts';
import { clientAddressSeen, clientIp, guardArea, isUnlisted } from '#lib/server/http.ts';
import { createLogger, type Logger } from '#lib/server/logger.ts';
import { movedTo } from '#lib/server/moved-pages.ts';
import { toolSite } from '#lib/server/tools/site.ts';
import { SpaceNotFoundError, SpaceUnavailableError } from '#lib/server/sync/space-reader.ts';
import { getTextDirection } from '#lib/paraglide/runtime.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';

const fallbackLogger = createLogger({
	level: process.env.LOG_LEVEL ?? 'info',
	pretty: process.env.NODE_ENV !== 'production'
});

const setupPage = (message: string) =>
	`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Local Network setup</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:44rem;margin:4rem auto;padding:0 1rem;color:#18181b}pre{background:#f4f4f5;padding:1rem;border-radius:.5rem;white-space:pre-wrap}</style></head>
<body><h1>Local Network isn't configured yet</h1><p>The server could not connect its root AT Protocol account. Check your environment variables (see <code>.env.example</code>) or run <code>pnpm dev</code>, which starts a local spaces-enabled PDS too.</p><pre>${message.replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[c]!)}</pre></body></html>`;

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * The server hooks over `app`, the process-wide app by default, logging with `logger` until a request has the app's
 * own. Tests pass their own of each.
 */
export function serverHooks({
	app: loadApp = getApp,
	logger = fallbackLogger
}: { app?: () => Promise<App>; logger?: Logger } = {}) {
	const init: ServerInit = async () => {
		// Vitest's browser projects serve their assets through SvelteKit's dev server, which runs this. A test run has no
		// configuration for the app, so starting it would only log that it couldn't.
		if (process.env.NODE_ENV === 'test') return;

		try {
			await loadApp();
		} catch (error) {
			logger.error('Local Network could not start; requests will show the setup page', { err: error });
		}
	};

	let addressNoted = false;

	const handle: Handle = async ({ event, resolve }) => {
		// The tools' own hosts need nothing from the app, so they answer even while it isn't configured.
		const tool = toolSite(event.request, event.url.pathname);

		if (tool) return gzipped(event.request, tool);

		const moved = movedTo(event.url);

		if (moved) redirect(308, moved);

		const requestId = event.request.headers.get('x-request-id')?.slice(0, 64) || randomUUID();
		event.locals.requestId = requestId;

		let app;

		try {
			app = await loadApp();
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);

			return new Response(setupPage(process.env.NODE_ENV === 'production' ? 'See the server logs.' : message), {
				status: 503,
				headers: { 'content-type': 'text/html; charset=utf-8', 'retry-after': '30' }
			});
		}

		event.locals.app = app;
		const { pathname } = event.url;
		const quiet = pathname.startsWith('/_app/') || pathname === '/healthz';

		return app.logger.request(
			{ requestId, method: event.request.method, path: pathname },
			(log) => {
				// Once per process, on the first request a proxy passed on, so the logs show what the proxies send without
				// repeating it.
				const proxied = event.request.headers.has('x-real-ip') || event.request.headers.has('x-forwarded-for');

				if (!quiet && proxied && !addressNoted) {
					addressNoted = true;
					log.set({ clientAddress: clientAddressSeen(event) });
				}

				return serve(app, log, { event, resolve });
			},
			{ quiet }
		);
	};

	/** Answers a request the app can take, with `log` writing its line. */
	const serve = async (app: App, log: Logger, { event, resolve }: Parameters<Handle>[0]) => {
		event.locals.log = log;

		const { requestId } = event.locals;
		const isXrpc = event.url.pathname.startsWith('/xrpc/');

		if (MUTATING.has(event.request.method) && !isXrpc && !app.limits.write.take(`ip:${clientIp(event)}`)) {
			return new Response('Too many requests. Slow down a little.', { status: 429, headers: { 'retry-after': '30' } });
		}

		const token = event.cookies.get(SESSION_COOKIE);
		event.locals.sessionToken = token;
		event.locals.viewer = null;

		if (token && !isXrpc) {
			const did = await app.sessions.resolve(token);

			if (did) {
				event.locals.viewer = await app.viewer(did);
				// The cookie stays so the login page can say why. Signing in again replaces it.
				event.locals.reauth = !event.locals.viewer;
			} else {
				event.cookies.delete(SESSION_COOKIE, { path: '/' });
			}
		}

		// An xrpc call never reads the sign-in cookie, so it gets the flags a signed-out visitor does. A route that has
		// checked a service token can evaluate flags for that token's DID itself.
		const { viewer } = event.locals;
		event.locals.flags = await app.flags.evaluate(viewer?.did ?? null);

		if (!isXrpc) {
			const cookie = event.cookies.get(PREVIEW_COOKIE);
			const preview = cookie && viewer ? await app.flags.preview(viewer, cookie, token) : null;

			if (preview) {
				event.locals.flags = { ...event.locals.flags, ...preview };
				event.locals.flagPreview = preview;
			} else if (cookie) {
				// Expired, someone else's, or its staff member lost the permission: it can't come back, so it goes.
				event.cookies.delete(PREVIEW_COOKIE, { path: '/' });
			}
		}

		event.locals.colorScheme = colorScheme(
			Boolean(event.locals.flags.lightMode),
			event.cookies.get(COLOR_SCHEME_COOKIE)
		);

		guardArea(event.locals, event.url, event.route.id);

		let headWritten = false;

		// Paraglide's middleware runs the page under the locale its cookie names, so messages and getLocale() read
		// it. It's handed the request without its body, which it would otherwise clone, keeping a copy of every
		// upload: the locale only comes from the headers.
		const localeRequest = new Request(event.request.url, { headers: event.request.headers });

		// The text and data faces set most lines and differ in width from the system fallbacks, so arriving after
		// the first paint they moved the whole page (Lighthouse's CLS). Their Latin files are preloaded with
		// the CSS; the title and heading faces, and the other subsets, load only for pages that need them.
		const response = gzipped(
			event.request,
			await paraglideMiddleware(localeRequest, ({ locale }) =>
				resolve(event, {
					preload: ({ type, path }) =>
						type === 'js' ||
						type === 'css' ||
						(type === 'font' && /(onest|jetbrains-mono)-latin-wght-normal\.[\w-]+\.woff2$/.test(path)),
					// The marker is in the first chunk, app.html's head, after the html tag's lang, dir and colour mode. Later chunks are
					// left alone, whatever they hold.
					transformPageChunk: ({ html }) => {
						if (headWritten || !html.includes(CRAWLER_HEAD)) return html;
						headWritten = true;

						return withCrawlerHead(html, event.locals.crawlerHead)
							.replace('%lang%', locale)
							.replace('%dir%', getTextDirection(locale))
							.replace('%color-scheme%', event.locals.colorScheme);
					}
				})
			)
		);

		response.headers.set('x-request-id', requestId);
		response.headers.set('x-content-type-options', 'nosniff');
		response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
		response.headers.set('permissions-policy', 'camera=(), microphone=(), geolocation=(self), payment=()');

		if (isUnlisted(event.route.id)) response.headers.set('x-robots-tag', 'noindex');
		const cacheControl = response.headers.get('cache-control');

		// Paraglide varies every answer on Cookie, for the locale cookie, and cacheBriefly does for the session cookie, so a
		// copy made signed out is never what someone gets once signed in. A public immutable answer (an OG card, an
		// avatar, a recording) is the same for everyone, and varying it would have caches keep a copy per cookie, or none.
		if (cacheControl?.includes('public') && cacheControl.includes('immutable')) {
			const fields = (response.headers.get('vary') ?? '').split(',').map((field) => field.trim());
			const kept = fields.filter((field) => field && field.toLowerCase() !== 'cookie');

			if (kept.length) response.headers.set('vary', kept.join(', '));
			else response.headers.delete('vary');
		}

		if (app.config.publicUrl.startsWith('https:')) {
			response.headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
		}

		log.set({ did: event.locals.viewer?.did });

		return response;
	};

	const handleError: HandleServerError = (input) => {
		const { event } = input;
		const requestId = event.locals.requestId ?? randomUUID();

		// A space read says what went wrong rather than show the space as empty: gone (404), or its host down (503). The
		// reader has logged it already.
		if (input.error instanceof SpaceNotFoundError) return { status: 404, message: input.error.message, requestId };

		// Its own heading, since the error page heads an untitled 503 as the directory being offline.
		if (input.error instanceof SpaceUnavailableError) {
			return { status: 503, title: "Can't load this page", message: input.error.message, requestId };
		}

		if (input.kind === 'unknown') {
			(event.locals.log ?? logger).error('unhandled error', { err: input.error, path: event.url.pathname, requestId });

			if (input.error instanceof HappyViewError) {
				return {
					status: 503,
					message: "The DJ directory isn't answering right now. Try again in a minute.",
					requestId
				};
			}

			return { status: 500, message: 'Something went wrong on our side.', requestId };
		}

		return { status: input.error.status, message: input.error.message, requestId };
	};

	return { init, handle, handleError };
}

export const { init, handle, handleError } = serverHooks();
