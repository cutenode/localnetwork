import type { OnNavigate } from '$app/navigation';

/**
 * A `view-transition-name` for something shown on more than one page, so the browser morphs it from one page into the
 * next: `part` says which element (`photo`, `name`) and `key` whose it is (a record's URI). Every character a CSS name
 * can't hold is spelled out as `_<hex>_`, so two keys never come out the same: a page that uses a name twice skips its
 * whole transition.
 */
export const morphName = (part: string, key: string) =>
	`${part}-${key.replace(/[^a-zA-Z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(16)}_`)}`;

/**
 * The root layout's onNavigate: the browser snapshots the old page, SvelteKit draws the new one, and layout.css fades
 * one into the other while elements named on both (morphName) glide into place. A change on the same page (a filter's
 * query, a hash) swaps in place, as does every navigation under reduced motion or in a browser without view
 * transitions.
 */
export function transitionPages(navigation: OnNavigate) {
	const samePage = navigation.from?.url.pathname === navigation.to?.url.pathname;

	if (samePage || !document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return;

	return new Promise<void>((resolve) => {
		document.startViewTransition(async () => {
			resolve();
			await navigation.complete;
		});
	});
}
