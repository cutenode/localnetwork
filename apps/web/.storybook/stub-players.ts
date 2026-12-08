import type { BrowserContext } from 'playwright';
import type { BrowserCommand } from 'vitest/node';

/** The platform players a story can open (`#lib/mix/links.ts`). */
const PLAYERS = /^https:\/\/(w\.soundcloud\.com|player-widget\.mixcloud\.com)\//;

const stubbed = new WeakSet<BrowserContext>();

/**
 * Answers SoundCloud's and Mixcloud's players with a page that shows the URL it was asked for, so the story tests
 * open players without loading the real widgets. Storybook itself still shows the real ones. The page is opaque
 * white in either theme: a see-through frame's text, blended over a light story, came out a level off in places
 * on some launches.
 */
export const stubPlayers: BrowserCommand = async ({ context }) => {
	if (stubbed.has(context)) return;
	stubbed.add(context);

	await context.route(PLAYERS, (route) =>
		route.fulfill({
			contentType: 'text/html',
			body: `<!doctype html><title>Player stub</title><style>html { background: #fff }</style><p>${route.request().url().replaceAll('&', '&amp;')}</p>`
		})
	);
	// An address that can't exist (a recording at audio.invalid) fails at once, as it would once DNS answered, so the
	// story doesn't wait on a lookup: with DNS slow, a shot caught the player before its audio failed.
	await context.route(/^https?:\/\/[^/]+\.invalid[:/]/, (route) => route.abort('namenotresolved'));
	// A documentation address (192.0.2.0/24, a capture that never arrives) never answers, so the story stays loading. Left
	// to the network, some runs got a refusal at once instead, and the story drew the capture as failed.
	await context.route(/^https?:\/\/192\.0\.2\.\d+[:/]/, () => undefined);
};
