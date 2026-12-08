import { afterEach, beforeEach, expect, inject } from 'vitest';
import { page } from 'vitest/browser';

declare module 'vitest' {
	interface ProvidedContext {
		/** Whether the stories are drawn in the pinned browser, so their screenshots can be compared, what to
		 *  screenshot when it isn't the story's own root, and where the encoded captures are served (vite.config.ts). */
		screens: { compare: boolean; element?: string; captures: string };
	}
}

// The story test runner draws each story into a div it adds to the page, and removes it when the next story starts.
// What a story adds to the page itself (a menu, a dialog) comes after it, so the story's root is the first element
// added since the test began.
let before = new Set<Element>();

beforeEach(() => {
	before = new Set(document.body.children);
});

// Audio and video stay where they start: a player that plays as it opens (the set player) ran on in real time, so a
// shot under load came a second later than its saved one. At rate 0 it still counts as playing.
addEventListener(
	'play',
	({ target }) => {
		if (target instanceof HTMLMediaElement) target.playbackRate = 0;
	},
	{ capture: true }
);

/** The viewport units that follow a frame's height (vh, vb, vmin, vmax, and their s, l and d forms) in every rule on the
 *  page, rewritten as the pixels they are in a frame of this size. Returns what puts the rules back, since the stories
 *  of one file share their page and its styles. */
const holdViewportUnits = (width: number, height: number) => {
	// What 100 of each unit is: the frame's height, or for vmin and vmax its shorter or longer side.
	const unitSize = (unit: string) =>
		unit === 'vmin' ? Math.min(width, height) : unit === 'vmax' ? Math.max(width, height) : height;

	const undo: (() => void)[] = [];

	const hold = (rules: CSSRuleList) => {
		for (const rule of rules) {
			if (rule instanceof CSSStyleRule)
				for (const name of rule.style) {
					const value = rule.style.getPropertyValue(name);

					const held = value.replaceAll(
						/(-?[\d.]+)[sld]?(vh|vb|vmin|vmax)\b/g,
						(_, n: string, unit: string) => `${(Number(n) * unitSize(unit)) / 100}px`
					);

					if (held === value) continue;

					const priority = rule.style.getPropertyPriority(name);

					rule.style.setProperty(name, held, priority);
					undo.push(() => rule.style.setProperty(name, value, priority));
				}

			// Rules inside @media, @supports and @layer, and nested ones.
			if ('cssRules' in rule) hold(rule.cssRules);
		}
	};

	for (const sheet of document.styleSheets) hold(sheet.cssRules);

	return () => {
		for (const step of undo) step();
	};
};

/**
 * After each story's play test, the story as drawn matches the screenshot saved for it and its project,
 * exactly, with its fonts loaded and animations stopped (a moving TUI story is held on its first frame by
 * its play test). A story whose content can't be the same twice (a clock, random data, video) carries the
 * `no-screenshot` tag, with why beside it. `pnpm test:storybook --update`, run twice, saves them again.
 */
afterEach(async ({ story, task }) => {
	const { compare, element, captures } = inject('screens');

	if (task.result?.state === 'fail' || !compare || story?.tags.includes('no-screenshot')) return;

	const root = element
		? document.querySelector(element)
		: [...document.body.children].find((child) => !before.has(child));

	if (!root) throw new Error(`${task.name}: no story on the page`);
	await document.fonts.ready;

	// Every image loaded and decoded, so none is still coming at the shot. Decoded, so it isn't drawn first from a quick
	// scaling and then a better one, and eager, since a lazy one outside the frame would never start. One that fails
	// keeps its alt, but not a capture: each one a story shows is a file `pnpm fixtures:captures` encoded
	// (.storybook/captures.ts), and one that isn't there would be drawn as its alt. An image from another origin that
	// hasn't come is left to load: the stories of a capture that never arrives point at 192.0.2.1, which nothing answers.
	const images = [...root.querySelectorAll('img')].filter(
		(img) => img.complete || new URL(img.currentSrc || img.src, location.href).origin === location.origin
	);

	await Promise.all(
		images.map((img) => {
			img.loading = 'eager';

			return img.decode().catch(() => {
				const { origin, pathname } = new URL(img.currentSrc || img.src, location.href);

				if (origin === location.origin && pathname.startsWith(captures))
					throw new Error(`${task.name}: ${pathname} isn't an encoded capture; run \`pnpm fixtures:captures\``);
			});
		})
	);

	// The shot is taken of the runner's page, where the story's frame shows the story only down to the frame's bottom,
	// so a story taller than its frame came out cut there, with the runner's page below. The frame grows to the story's
	// bottom first, its viewport units held at the frame's height so a page at least a screen tall (the layout's
	// min-h-svh) doesn't grow with it. Each story sets its frame's size before it runs, so the next starts at its own.
	const bottom = () => Math.ceil(root.getBoundingClientRect().bottom + scrollY);
	const release = bottom() > innerHeight ? holdViewportUnits(innerWidth, innerHeight) : () => undefined;

	try {
		for (let grown = 0; bottom() > innerHeight; grown++) {
			if (grown === 3)
				throw new Error(`${task.name}: still taller than its frame at ${innerHeight}px, so it grows with it`);

			// As tall as the whole page, which can run past the story: the edit bar (`fixed bottom-0`) keeps its own height
			// free under it. Then nothing scrolls, and the bar sits in that space, below the story's shot, as a window that
			// tall draws it. Grown only to the story, the page still scrolled, and the bar was drawn over the story's last
			// rows in some runs and left out in others.
			await page.viewport(innerWidth, Math.max(bottom(), document.documentElement.scrollHeight));
		}

		await expect
			.element(page.elementLocator(root))
			.toMatchScreenshot({ screenshotOptions: { animations: 'disabled' } });
	} finally {
		release();
	}
});
