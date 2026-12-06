/**
 * What the link-preview cards are drawn with. Satori lays them out from inline styles only (no Tailwind, no custom
 * properties), so the theme's values are repeated here from packages/tokens/theme.css.
 */

/** Every card's size: the 1.91:1 picture Open Graph and X's large card show. */
export const CARD = { width: 1200, height: 630 } as const;

export const ink = {
	canvas: '#07080d',
	raised: '#161923',
	well: '#1b1e29',
	line: '#232735',
	lineStrong: '#323748',
	fg: '#f5f7fb',
	fgSoft: '#d3d8e2',
	fgMuted: '#9ea6b8',
	fgSubtle: '#8a92a6'
} as const;

/**
 * The static fonts the server renders with come first (Satori reads a variable font at its default weight only), then
 * the site's variable ones, which Storybook has.
 */
export const SANS = "'Instrument Sans', 'Instrument Sans Variable', sans-serif";

export const MONO = "'JetBrains Mono', 'JetBrains Mono Variable', monospace";

/** Up to `lines` lines of text, cut with an ellipsis, in a way both Satori and browsers read. */
export const clamp = (lines: number) =>
	`display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: ${lines}; overflow: hidden; text-overflow: ellipsis; word-break: break-word;`;

/** A name's size: as large as fits two lines of the space it's given. */
export function nameSize(name: string, sizes: readonly [chars: number, px: number][]): number {
	return sizes.find(([chars]) => name.length <= chars)?.[1] ?? sizes.at(-1)![1];
}
