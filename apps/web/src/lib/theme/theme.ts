import { contrast } from '@localnetwork/ui/contrast.ts';

/*
 * An owner's look for their pages as theme code carries it: colors by role for dark and light, a display font and
 * corners. Profiles and events keep it as the computer.localnetwork.defs#theme object, and record.ts converts between
 * the two.
 */

export const SCHEMES = ['dark', 'light'] as const;

export type Scheme = (typeof SCHEMES)[number];

/** The Style lab's page-title fonts, as LOC-1220 lists them. Left out, a page uses the site's title font. */
export const DISPLAY_FONTS = [
	'sofia-sans-extra-condensed',
	'anton',
	'league-gothic',
	'big-shoulders-display',
	'archivo-condensed',
	'antonio',
	'archivo-expanded',
	'unbounded',
	'syne',
	'dela-gothic-one',
	'gasoek-one',
	'climate-crisis',
	'instrument-serif-italic'
] as const;

export type DisplayFont = (typeof DISPLAY_FONTS)[number];

export const CORNERS = ['square', 'soft', 'round'] as const;

export type Corners = (typeof CORNERS)[number];

/** Colors by what they color, each lowercase #rrggbb unless `C` says otherwise. The four the lexicon requires come first. */
export type Palette<C = string> = {
	background: C;
	text: C;
	accent: C;
	onAccent: C;
	surface?: C;
	border?: C;
	textMuted?: C;
	accentSoft?: C;
	art?: C;
};

export type Role = keyof Palette;

/** Every role, in the order theme code prints them: the required four, then the rest. */
export const ROLES: readonly Role[] = [
	'background',
	'text',
	'accent',
	'onAccent',
	'surface',
	'border',
	'textMuted',
	'accentSoft',
	'art'
];

export type FullPalette = Required<Palette>;

/** What theme code carries: a theme without basedOn, with its colors as #rrggbb. */
export type Look = {
	name: string;
	defaultScheme: Scheme;
	dark?: Palette;
	light?: Palette;
	displayFont?: DisplayFont;
	corners?: Corners;
};

/** The site's own colors (packages/tokens/theme.css), which a theme starts from and falls back to. */
export const SITE_PALETTES: Record<Scheme, FullPalette> = {
	dark: {
		background: '#07080d',
		text: '#f5f7fb',
		accent: '#00e1ff',
		onAccent: '#0a0a0f',
		surface: '#12141c',
		border: '#232735',
		textMuted: '#9ea6b8',
		accentSoft: '#06262f',
		art: '#05060a'
	},
	light: {
		background: '#f4f4f1',
		text: '#0d0e11',
		accent: '#7c3aed',
		onAccent: '#ffffff',
		surface: '#fafaf8',
		border: '#e3e3de',
		textMuted: '#5a5d66',
		accentSoft: '#eae5f1',
		art: '#eeeeea'
	}
};

const WHITE = '#ffffff';

const BLACK = '#000000';

/** The near-white and near-black a theme's text defaults to: the site's own text colors. */
const LIGHT_INK = SITE_PALETTES.dark.text;

const DARK_INK = SITE_PALETTES.light.text;

/** A #rrggbb color's red, green and blue, 0 to 255. */
export const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** Red, green and blue as #rrggbb, each rounded to a whole channel. */
export const toHex = (rgb: number[]) => `#${rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`;

/** `a` moved `t` of the way to `b`, channel by channel. */
export function mix(a: string, b: string, t: number): string {
	const [x, y] = [channels(a), channels(b)];

	return toHex(x.map((v, i) => v + (y[i] - v) * t));
}

/** Whichever of two inks reads better on a background. */
const better = (background: string, a: string, b: string) =>
	contrast(background, a) >= contrast(background, b) ? a : b;

/** A background that white reads on better than black does: the page wants light text. */
export const isDark = (background: string) => better(background, WHITE, BLACK) === WHITE;

/** The required roles worked out from the background, for a palette that gave only some of them. */
export function requiredRoles(given: Partial<Palette> & { background: string }): Palette {
	const { background } = given;
	const accent = given.accent ?? SITE_PALETTES[isDark(background) ? 'dark' : 'light'].accent;

	return {
		...given,
		text: given.text ?? better(background, LIGHT_INK, DARK_INK),
		accent,
		onAccent: given.onAccent ?? better(accent, SITE_PALETTES.dark.onAccent, WHITE)
	};
}

/** Every role, with the ones left out mixed from the background and text, as LOC-1221 plans. */
export function completePalette(palette: Palette): FullPalette {
	const { background, text, accent } = palette;
	const surface = palette.surface ?? mix(background, text, 0.06);

	return {
		...palette,
		surface,
		border: palette.border ?? mix(background, text, 0.16),
		textMuted: palette.textMuted ?? quieter(text, background, surface),
		accentSoft: palette.accentSoft ?? mix(background, accent, 0.2),
		art: palette.art ?? mix(background, BLACK, 0.35)
	};
}

/** Text faded toward the background as far as it can go while still reading at 4.5:1 on the page and on cards. */
function quieter(text: string, background: string, surface: string): string {
	for (const t of [0.32, 0.24, 0.16, 0.08]) {
		const muted = mix(text, background, t);

		if (contrast(muted, background) >= 4.5 && contrast(muted, surface) >= 4.5) return muted;
	}

	return text;
}

export type Pair = { fg: Role; bg: Role; min: number };

/** The pairs a themed page draws, and the ratio each needs (LOC-1221). */
export const PAIRS: readonly Pair[] = [
	{ fg: 'text', bg: 'background', min: 4.5 },
	{ fg: 'text', bg: 'surface', min: 4.5 },
	{ fg: 'textMuted', bg: 'background', min: 4.5 },
	{ fg: 'textMuted', bg: 'surface', min: 4.5 },
	{ fg: 'onAccent', bg: 'accent', min: 4.5 },
	{ fg: 'text', bg: 'accentSoft', min: 4.5 },
	{ fg: 'text', bg: 'art', min: 4.5 },
	// Links draw text in the accent, so it reads at the body text's ratio on the page and on cards.
	{ fg: 'accent', bg: 'background', min: 4.5 },
	{ fg: 'accent', bg: 'surface', min: 4.5 }
];

export type ContrastProblem = Pair & { scheme: Scheme; ratio: number };

/**
 * The pairs that don't reach their ratio, in each palette the look has. Titles on covers only count when the owner
 * picked the art color, since a mixed one is a starting point the covers' own fade takes care of.
 */
export function contrastProblems(look: Look): ContrastProblem[] {
	return SCHEMES.flatMap((scheme) => {
		const palette = look[scheme];

		if (!palette) return [];

		const full = completePalette(palette);

		return PAIRS.flatMap((pair) => {
			if (pair.bg === 'art' && !palette.art) return [];

			const ratio = contrast(full[pair.fg], full[pair.bg]);

			return ratio < pair.min ? [{ ...pair, scheme, ratio }] : [];
		});
	});
}

/** The nearest shade of `fg`, lighter or darker as `bg` needs, that reads at `min` on `bg`. */
export function nudge(fg: string, bg: string, min: number): string {
	const target = better(bg, WHITE, BLACK);

	for (let step = 1; step < 50; step++) {
		const shade = mix(fg, target, step / 50);

		if (contrast(shade, bg) >= min) return shade;
	}

	return target;
}
