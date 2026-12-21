import type { OnNavigate } from '$app/navigation';
import { retarget, snapshot } from './retarget.ts';

/**
 * A `view-transition-name` for something shown on more than one page, so the browser morphs it from one page into the
 * next: `part` says which element (`photo`, `name`) and `key` whose it is (a record's URI). Every character a CSS name
 * can't hold is spelled out as `_<hex>_`, so two keys never come out the same: a page that uses a name twice skips its
 * whole transition.
 */
export const morphName = (part: string, key: string) =>
	`${part}-${key.replace(/[^a-zA-Z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(16)}_`)}`;

/**
 * Marks the cards (`data-morph`, the page each opens) for the pages at either end of a navigation, so only the card
 * being opened or closed morphs and the rest of its list leaves with the page (layout.css).
 */
function markMorphs(ends: (string | undefined)[]) {
	for (const card of document.querySelectorAll<HTMLElement>('[data-morph]')) {
		card.toggleAttribute('data-morphing', ends.includes(card.dataset.morph));
	}
}

/** How long a navigation waits at most for a named photo on the new page to load. */
const PHOTO_WAIT_MS = 250;

/**
 * Waits for the named photos on the new page to be ready to draw, PHOTO_WAIT_MS at most, so the browser doesn't capture
 * one still loading as an empty tile that pops in once the morph is over.
 */
function photosReady() {
	const named = [...document.images].filter((image) => getComputedStyle(image).viewTransitionName !== 'none');

	return Promise.race([
		Promise.allSettled(named.map((image) => image.decode())),
		new Promise((resolve) => setTimeout(resolve, PHOTO_WAIT_MS))
	]);
}

/**
 * The root layout's onNavigate: the browser snapshots the old page, SvelteKit draws the new one, and layout.css fades
 * one into the other while elements named on both (morphName) glide into place. A navigation while another is still
 * moving (back, a shortcut key) picks up from where that one is (retarget.ts); one during a mode sweep lets the sweep
 * finish at once. A change on the same page (a filter's query, a hash) swaps in place, as does every navigation under
 * reduced motion or in a browser without view transitions, and ends any transition still running so the new page
 * isn't hidden under its pictures.
 */
export function transitionPages(navigation: OnNavigate) {
	const ends = [navigation.from?.url.pathname, navigation.to?.url.pathname];
	const samePage = ends[0] === ends[1];
	const running = document.activeViewTransition;

	if (samePage || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) {
		running?.skipTransition();

		return;
	}

	const before = running && !running.types.has('theme') ? snapshot() : undefined;

	markMorphs(ends);

	return new Promise<void>((resolve) => {
		const transition = document.startViewTransition(async () => {
			resolve();

			try {
				await navigation.complete;
			} catch {
				// It failed or another navigation cut it short, so there's no page to move to.
				transition.skipTransition();

				return;
			}

			markMorphs(ends);
			await photosReady();
		});

		// Skipped before it starts moving (this navigation failed, or another came first), there's nothing to carry over.
		void transition.ready.then(
			() => before && retarget(transition, before),
			() => undefined
		);
	});
}
