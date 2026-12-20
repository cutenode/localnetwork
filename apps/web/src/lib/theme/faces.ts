import antonio from '@fontsource/antonio/files/antonio-latin-700-normal.woff2?url';
import anton from '@fontsource/anton/files/anton-latin-400-normal.woff2?url';
import bigShoulders from '@fontsource/big-shoulders-display/files/big-shoulders-display-latin-900-normal.woff2?url';
import climateCrisis from '@fontsource/climate-crisis/files/climate-crisis-latin-400-normal.woff2?url';
import gasoekOne from '@fontsource/gasoek-one/files/gasoek-one-latin-400-normal.woff2?url';
import instrumentSerif from '@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2?url';
import leagueGothic from '@fontsource/league-gothic/files/league-gothic-latin-400-normal.woff2?url';
import sofiaSans from '@fontsource/sofia-sans-extra-condensed/files/sofia-sans-extra-condensed-latin-800-normal.woff2?url';
import syne from '@fontsource/syne/files/syne-latin-800-normal.woff2?url';
import unbounded from '@fontsource/unbounded/files/unbounded-latin-800-normal.woff2?url';
import { completePalette, mix, type Corners, type DisplayFont, type FullPalette, type Palette } from './theme.ts';

/**
 * How a display font draws: its family, and the stretch, style, weight and tracking its one face has. `file` is that
 * face's Latin woff2, for the fonts the site doesn't serve itself.
 */
export type Face = {
	label: string;
	name: string;
	family: string;
	stretch: string;
	style: 'normal' | 'italic';
	weight: number;
	tracking: string;
	file?: string;
};

const TITLE_FALLBACK = "'Archivo Fallback', 'Onest Variable', ui-sans-serif, system-ui, sans-serif";

const face = (label: string, name: string, weight: number, extra: Partial<Face> = {}): Face => ({
	label,
	name,
	family: `'${name}', ${TITLE_FALLBACK}`,
	stretch: '100%',
	style: 'normal',
	weight,
	tracking: '0',
	...extra
});

/** The site's own page-title face, which a look without a display font keeps. */
export const SITE_FACE = face('The site’s (Archivo Expanded)', 'Archivo Variable', 900, {
	stretch: '125%',
	tracking: '-0.03em'
});

/**
 * The record's display fonts (LOC-1220) as the Style lab draws them, Latin only and one weight each. Archivo Condensed
 * and Expanded are the site's own Archivo at its narrowest and widest, and Dela Gothic One is the site's heading face,
 * so they have no `file`.
 */
export const FACES: Record<DisplayFont, Face> = {
	'sofia-sans-extra-condensed': face('Sofia Sans Extra Condensed', 'Sofia Sans Extra Condensed', 800, {
		file: sofiaSans
	}),
	anton: face('Anton', 'Anton', 400, { file: anton }),
	'league-gothic': face('League Gothic', 'League Gothic', 400, { file: leagueGothic }),
	'big-shoulders-display': face('Big Shoulders Display', 'Big Shoulders Display', 900, { file: bigShoulders }),
	'archivo-condensed': face('Archivo Condensed', 'Archivo Variable', 800, { stretch: '62%', tracking: '-0.01em' }),
	antonio: face('Antonio', 'Antonio', 700, { file: antonio }),
	'archivo-expanded': face('Archivo Expanded', 'Archivo Variable', 900, { stretch: '125%', tracking: '-0.03em' }),
	unbounded: face('Unbounded', 'Unbounded', 800, { tracking: '-0.02em', file: unbounded }),
	syne: face('Syne', 'Syne', 800, { tracking: '-0.02em', file: syne }),
	'dela-gothic-one': face('Dela Gothic One', 'Dela Gothic One', 400),
	'gasoek-one': face('Gasoek One', 'Gasoek One', 400, { file: gasoekOne }),
	'climate-crisis': face('Climate Crisis', 'Climate Crisis', 400, { tracking: '-0.02em', file: climateCrisis }),
	'instrument-serif-italic': face('Instrument Serif Italic', 'Instrument Serif', 400, {
		style: 'italic',
		tracking: '-0.01em',
		file: instrumentSerif
	})
};

/** The fonts added to the page so far, so each downloads once. */
const added = new Set<DisplayFont>();

/**
 * Adds `font`'s face to the page the first time a look uses it. As a FontFace rather than a stylesheet of all of them,
 * a page downloads only the one it draws, and the site's CSS carries none of them.
 */
export function addFace(font: DisplayFont | undefined) {
	if (!font || added.has(font)) return;
	const { name, style, weight, file } = FACES[font];

	if (!file) return;
	added.add(font);
	document.fonts.add(new FontFace(name, `url(${file})`, { style, weight: String(weight), display: 'swap' }));
}

/** The site's radius steps (packages/tokens/theme.css) for each corner style. Soft is the site's own. */
const RADII: Record<Corners, Record<'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl', number>> = {
	square: { xs: 2, sm: 2, md: 2, lg: 2, xl: 2, '2xl': 2 },
	soft: { xs: 4, sm: 6, md: 8, lg: 10, xl: 14, '2xl': 16 },
	round: { xs: 10, sm: 14, md: 16, lg: 20, xl: 24, '2xl': 28 }
};

/**
 * The site's color tokens for one palette, every role filled in. The steps between roles that a real page layers
 * (raised and well surfaces, a stronger line, softer text) are mixed from the roles around them.
 */
export function paletteTokens(palette: Palette) {
	const full: FullPalette = completePalette(palette);

	return {
		'--color-bg': full.background,
		'--color-sunken': mix(full.background, full.art, 0.5),
		'--color-card': full.surface,
		'--color-raised': mix(full.surface, full.text, 0.03),
		'--color-well': mix(full.surface, full.text, 0.06),
		'--color-line': full.border,
		'--color-line-strong': mix(full.border, full.text, 0.12),
		'--color-fg': full.text,
		'--color-fg-soft': mix(full.text, full.textMuted, 0.5),
		'--color-muted': full.textMuted,
		'--color-fg-subtle': full.textMuted,
		'--color-fg-inverse': full.background,
		'--color-accent': full.accent,
		'--color-acc-ink': full.onAccent,
		'--color-acc-soft': full.accentSoft,
		'--color-art': full.art
	};
}

/** The tokens for a look's corners and display font: `--radius-*` steps, and `--theme-title-*` for the page title. */
export function cornerAndTitleTokens(corners: Corners | undefined, font: DisplayFont | undefined) {
	const radii = Object.entries(RADII[corners ?? 'soft']).map(([step, px]) => [`--radius-${step}`, `${px}px`]);
	const title = font ? FACES[font] : SITE_FACE;

	return {
		...Object.fromEntries(radii),
		'--theme-title-family': title.family,
		'--theme-title-stretch': title.stretch,
		'--theme-title-style': title.style,
		'--theme-title-weight': String(title.weight),
		'--theme-title-tracking': title.tracking
	};
}

/** Tokens as a `style` attribute. Every value came from the reader or these tables, so none needs escaping. */
export const styleOf = (tokens: Record<string, string>) =>
	Object.entries(tokens)
		.map(([name, value]) => `${name}: ${value}`)
		.join('; ');
