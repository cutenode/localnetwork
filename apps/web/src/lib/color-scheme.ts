/**
 * The page's colour mode, written as a class on <html> by the server hook so the first paint is already right.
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

/** Each mode's page ground and accent, for the browser's bar and the header switch's swatches. */
export const SCHEME_COLORS = {
	dark: { ground: '#07080d', accent: '#00e1ff' },
	light: { ground: '#f4f4f1', accent: '#7c3aed' },
	green: { ground: '#123d24', accent: '#ff9eca' }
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
