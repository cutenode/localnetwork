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

/** The space CardFrame leaves either side of a card's content, which is CARD's width less two of these. */
export const GUTTER = 72;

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
 * The Fontsource subsets the server draws each of the site's faces from, one static file each (server/og/fonts.ts).
 * Satori keeps one font a name and weight, so each file gets a name of its own and a face's stack names them all.
 */
export const FACES = {
	Onest: ['latin', 'latin-ext', 'vietnamese', 'cyrillic', 'cyrillic-ext'],
	'Archivo Expanded': ['latin', 'latin-ext', 'vietnamese'],
	'JetBrains Mono': ['latin'],
	'Dela Gothic One': ['latin', 'latin-ext']
} as const;

export type Face = keyof typeof FACES;

/** The name the server gives one of a face's files. */
export const fileName = (face: Face, subset: string) => `${face} ${subset}`;

/** A font-family of every file of `faces`, for Satori, then the site's own faces, which Storybook has. */
const stack = (faces: Face[], site: string) =>
	[...faces.flatMap((face) => FACES[face].map((subset) => `'${fileName(face, subset)}'`)), site].join(', ');

/** Words, as the site sets them. */
export const SANS = stack(['Onest'], "'Onest Variable', sans-serif");

/** Data: times, counts and the address. */
export const MONO = stack(['JetBrains Mono', 'Onest'], "'JetBrains Mono Variable', monospace");

/** Dates, as the site sets headings and dates: Dela Gothic One, which has one weight, with Onest for what it lacks. */
export const HEADING = `font-family: ${stack(['Dela Gothic One', 'Onest'], "'Dela Gothic One', 'Onest Variable', sans-serif")}; font-weight: 400;`;

/** How far apart a title's letters are set, in em, as text-title sets them. */
export const TITLE_TRACKING = -0.03;

/**
 * Titles and the wordmark, as text-title sets them: Archivo at its widest and at 900, with Onest for the scripts
 * Archivo lacks. The server draws a static cut of that instance, so `font-stretch` is for the browser.
 */
export const TITLE = `font-family: ${stack(['Archivo Expanded', 'Onest'], "'Archivo Variable', 'Onest Variable', sans-serif")}; font-weight: 900; font-stretch: 125%; letter-spacing: ${TITLE_TRACKING}em;`;

/** Up to `lines` lines of text, cut with an ellipsis, in a way both Satori and browsers read. */
export const clamp = (lines: number) =>
	`display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: ${lines}; overflow: hidden; text-overflow: ellipsis; word-break: break-word;`;
