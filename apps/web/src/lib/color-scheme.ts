/**
 * The page's color mode, written as a class on <html> by the server hook so the first paint is already right.
 * `auto` follows the system's light or dark setting (packages/tokens/theme.css's `light` variant), `dark`, `light` and
 * `green` (src/lib/ui/theme.css) are a visitor's pick, kept in a cookie. While the `lightMode` flag is off every page
 * is `dark`.
 */
export const COLOR_SCHEMES = ['auto', 'dark', 'light', 'green'] as const;

export type ColorScheme = (typeof COLOR_SCHEMES)[number];

export const COLOR_SCHEME_COOKIE = 'ln_color_scheme';

/** A year: the pick lasts until the visitor changes it. */
const MAX_AGE = 60 * 60 * 24 * 365;

/** The scheme a page renders in, from the flag and the cookie. Anything but a picked mode in the cookie is `auto`. */
export function colorScheme(lightMode: boolean, cookie: string | undefined): ColorScheme {
	if (!lightMode) return 'dark';

	return COLOR_SCHEMES.find((scheme) => scheme !== 'auto' && scheme === cookie) ?? 'auto';
}

/** Each mode's page ground, for the browser's bar. */
export const SCHEME_COLORS = {
	dark: { ground: '#07080d' },
	light: { ground: '#f4f4f1' },
	green: { ground: '#123d24' }
} as const;

/** Switches this page and keeps the pick for the next one. `auto` forgets the pick rather than storing it. */
export function applyColorScheme(scheme: ColorScheme, root: HTMLElement = document.documentElement) {
	root.classList.remove(...COLOR_SCHEMES);
	root.classList.add(scheme);
	document.cookie =
		scheme === 'auto'
			? `${COLOR_SCHEME_COOKIE}=; path=/; max-age=0; samesite=lax`
			: `${COLOR_SCHEME_COOKIE}=${scheme}; path=/; max-age=${MAX_AGE}; samesite=lax`;
}

/** Whether the page is drawn light right now: picked, or `auto` on a system set to light. In the browser only. */
export function drawnLight(root: HTMLElement = document.documentElement) {
	return (
		root.classList.contains('light') ||
		(root.classList.contains('auto') && matchMedia('(prefers-color-scheme: light)').matches)
	);
}

/**
 * Runs `apply`, which switches the page's mode, sweeping the new mode across the page in a circle from `from`, the
 * picked swatch's center. Without a point (a keyboard pick), under reduced motion, or in a browser without view
 * transition types, it just switches, ending any sweep or navigation still running so the new mode shows at once.
 */
export async function sweepIn(apply: () => void, from?: { x: number; y: number }) {
	const sweeps = from && 'ViewTransitionTypeSet' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches;

	if (!sweeps) {
		document.activeViewTransition?.skipTransition();

		return apply();
	}

	const radius = Math.hypot(Math.max(from.x, innerWidth - from.x), Math.max(from.y, innerHeight - from.y));
	// theme.css styles this transition by its type, apart from a navigation's (page-transitions.ts).
	const transition = document.startViewTransition({ update: apply, types: ['theme'] });

	try {
		await transition.ready;
	} catch {
		// A skipped transition still applies the mode; it only loses the sweep.
		return;
	}

	const sweep = document.documentElement.animate(
		{ clipPath: [`circle(0px at ${from.x}px ${from.y}px)`, `circle(${radius}px at ${from.x}px ${from.y}px)`] },
		{ duration: 550, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', pseudoElement: '::view-transition-new(root)' }
	);

	const cancel = () => sweep.cancel();

	// Cut short (a key pick, a navigation), it would go on clipping the next transition's new page.
	void transition.finished.then(cancel, cancel);
}
