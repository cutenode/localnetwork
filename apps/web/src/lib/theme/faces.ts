import { completePalette, mix, type Corners, type DisplayFont, type FullPalette, type Palette } from './theme.ts';

/** How a display font draws: its family, and the stretch, style, weight and tracking its one face has. */
export type Face = {
	label: string;
	family: string;
	stretch: string;
	style: 'normal' | 'italic';
	weight: number;
	tracking: string;
};

const TITLE_FALLBACK = "'Archivo Fallback', 'Onest Variable', ui-sans-serif, system-ui, sans-serif";

const face = (label: string, family: string, weight: number, extra: Partial<Face> = {}): Face => ({
	label,
	family: `'${family}', ${TITLE_FALLBACK}`,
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

/** The record's display fonts as the Style lab draws them. display-fonts.css serves the faces the site doesn't. */
export const FACES: Record<DisplayFont, Face> = {
	'sofia-sans-extra-condensed': face('Sofia Sans Extra Condensed', 'Sofia Sans Extra Condensed', 800),
	anton: face('Anton', 'Anton', 400),
	'league-gothic': face('League Gothic', 'League Gothic', 400),
	'big-shoulders-display': face('Big Shoulders Display', 'Big Shoulders Display', 900),
	'archivo-condensed': face('Archivo Condensed', 'Archivo Variable', 800, { stretch: '62%', tracking: '-0.01em' }),
	antonio: face('Antonio', 'Antonio', 700),
	'archivo-expanded': face('Archivo Expanded', 'Archivo Variable', 900, { stretch: '125%', tracking: '-0.03em' }),
	unbounded: face('Unbounded', 'Unbounded', 800, { tracking: '-0.02em' }),
	syne: face('Syne', 'Syne', 800, { tracking: '-0.02em' }),
	'dela-gothic-one': face('Dela Gothic One', 'Dela Gothic One', 400),
	'gasoek-one': face('Gasoek One', 'Gasoek One', 400),
	'climate-crisis': face('Climate Crisis', 'Climate Crisis', 400, { tracking: '-0.02em' }),
	'instrument-serif-italic': face('Instrument Serif Italic', 'Instrument Serif', 400, {
		style: 'italic',
		tracking: '-0.01em'
	})
};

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
