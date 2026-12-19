/**
 * What the link-preview cards are drawn with. Satori lays them out from inline styles only (no Tailwind, no custom
 * properties), so the theme's values are repeated here from packages/tokens/theme.css.
 */

/** Every card's size as it's laid out: the 1.91:1 picture Open Graph and X's large card show. */
export const CARD = { width: 1200, height: 630 } as const;

/**
 * How many pixels a card is drawn with for each one it's laid out in. Phones and most laptops show two or three pixels
 * a point, so a preview drawn at 1200×630 comes out soft on them.
 */
export const SCALE = 2;

/** A card's size as it's served, unless it had to be served at CARD's size to stay under the apps' byte limits. */
export const SERVED = { width: CARD.width * SCALE, height: CARD.height * SCALE } as const;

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
