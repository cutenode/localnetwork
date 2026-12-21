import type { composeStory } from 'storybook/preview-api';
import { afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { commands } from 'vitest/browser';
import { loadFonts } from '../src/lib/testing/fonts.ts';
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

declare global {
	interface Window {
		/** How many story test files the runner's page has started, counted by each file's frame (below). */
		storyFilesStarted?: number;
	}
}

// Every test file loads in a fresh frame of its project's one page, and every module the frame revalidates (a 304)
// leaves Chromium a shared-memory buffer that only a V8 collection frees (crbug.com/530892387). A project that went
// through 95 to 129 files without one, like the TUI projects' files that skip every story, reached Chromium's 32 GiB
// cap per process, and the page lost its sockets mid-run (VITEST_BROWSER_CONNECTION_CLOSED, LOC-1552). Vitest's own
// collection between files waits for low disk that never comes (https://github.com/vitest-dev/vitest/issues/12024),
// and a full collection costs 0.5 to 0.7 s on CI's runners, too much for every file, so one runs every few files.
const FILES_PER_COLLECTION = 10;

// The browser exposes `gc` (`--js-flags=--expose-gc`, .storybook/screens-browser.ts and vite.config.ts). Without it
// the page would die again, so the file fails instead.
if (!globalThis.gc) throw new Error("The stories' browser has no gc(): launch it with --js-flags=--expose-gc");

// The count lives on the runner's page, which outlasts each file's frame. It holds a number, not an object from this
// frame, so it keeps no frame alive.
window.parent.storyFilesStarted = (window.parent.storyFilesStarted ?? 0) + 1;

if (window.parent.storyFilesStarted % FILES_PER_COLLECTION === 0) globalThis.gc();

// Every story sees the same moment, set before a story's module reads the clock, so "tomorrow" and a date a week out
// draw the same each run and in each screenshot. Date.now() stands still; timers still run.
vi.setSystemTime(new Date('2026-11-20T12:00:00Z'));

beforeAll(() => commands.stubPlayers());

// Every font the theme declares is loaded before a story draws, so what measures the story sees its real layout.
beforeEach(loadFonts);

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
