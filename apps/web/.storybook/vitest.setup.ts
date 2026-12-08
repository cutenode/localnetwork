import type { composeStory } from 'storybook/preview-api';
import { afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { sticksOut } from '../src/lib/testing/sideways.ts';
import { VIEWPORTS } from '../src/lib/testing/viewports.ts';

declare module 'vitest/browser' {
	interface BrowserCommands {
		/** `stub-players.ts` */
		stubPlayers: () => Promise<void>;
	}
}

declare module 'vitest' {
	interface TestContext {
		/** The story under test, which the Storybook test runner composes and sets. */
		story?: ReturnType<typeof composeStory>;
	}
}

// Every story sees the same moment, set before a story's module reads the clock, so "tomorrow" and a date a week out
// draw the same each run and in each screenshot. Date.now() stands still; timers still run.
vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));

beforeAll(() => commands.stubPlayers());

// Every font the theme declares is loaded before a story draws, so what measures the story sees its real layout: under
// load, axe's target-size check once ran with the fallback font, whose tracklist links sit 23px apart instead of 24.
// Not fonts.css's Fallback faces: they're the system's Arial, which the screenshot browser's Linux image doesn't have,
// so they fail to load there, and they're only drawn while the real face is still coming.
beforeEach(() =>
	Promise.all([...document.fonts].flatMap((face) => (face.family.endsWith(' Fallback') ? [] : [face.load()])))
);

const PHONE = Number.parseInt(VIEWPORTS.phone.styles.width, 10);

/**
 * A phone never scrolls sideways: what's wider than its screen wraps, or scrolls in a box of its own. A story drawn at a
 * phone's width, by its project or by its own globals, fails when the page is wider, naming what sticks out.
 */
afterEach(({ story, task }) => {
	if (task.result?.state === 'fail' || !story || window.innerWidth > PHONE) return;

	const out = sticksOut();

	if (out) throw new Error(`${task.name} scrolls sideways at a phone's width: ${out}`);
});
