import {
	channels,
	CORNERS,
	DISPLAY_FONTS,
	ROLES,
	SCHEMES,
	toHex,
	type Look,
	type Palette,
	type Scheme
} from './theme.ts';

/*
 * A theme as profiles and events keep it, the computer.localnetwork.defs#theme object, and the way to and from a look.
 * Records hold each color as a site.standard.theme.color#rgb object; looks and theme code hold #rrggbb. The shape is
 * declared here with the open strings readers need, and ProfileRecord's LexiconRead checks it against the generated
 * lexicon type.
 */

/** A site.standard.theme.color#rgb: red, green and blue, each a whole number from 0 to 255. */
export type Rgb = { r: number; g: number; b: number };

export type StrongRef = { uri: string; cid: string };

/**
 * Every field is optional, since an event's theme only says how it differs from its party's. The strings stay open, as
 * the lexicon's known values are, so a record from a newer writer still reads.
 */
export type Theme = {
	name?: string;
	defaultScheme?: string;
	dark?: Palette<Rgb>;
	light?: Palette<Rgb>;
	displayFont?: string;
	corners?: string;
	basedOn?: StrongRef;
};

export const toRgb = (hex: string): Rgb => {
	const [r, g, b] = channels(hex);

	return { r, g, b };
};

export const fromRgb = ({ r, g, b }: Rgb): string => toHex([r, g, b]);

function convert<A, B>(palette: Palette<A>, color: (from: A) => B): Palette<B> {
	const { background, text, accent, onAccent } = palette;

	const converted: Palette<B> = {
		background: color(background),
		text: color(text),
		accent: color(accent),
		onAccent: color(onAccent)
	};

	for (const role of ROLES) {
		const from = palette[role];

		if (from !== undefined) converted[role] = color(from);
	}

	return converted;
}

/**
 * An event's whole theme: its own fields, and its party's for the ones it leaves out. A palette counts as one field,
 * so an event's dark palette replaces its party's whole. basedOn says where the party's look came from, not the
 * event's, so it never carries over.
 *
 * @public Only its tests call it until event pages show themes (LOC-1221).
 */
export function inheritTheme(event: Theme, party: Theme): Theme {
	const { basedOn: _basedOn, ...inherited } = party;

	return { ...inherited, ...event };
}

const known = <T extends string>(list: readonly T[], value: string | undefined): T | undefined =>
	list.find((item) => item === value);

/**
 * The look a theme draws, as theme code shows it. A font, corner style or scheme the site doesn't know is left out, so
 * the page uses the base one. The default scheme is the one asked for when its palette is there (or there is none),
 * else whichever palette the theme has.
 */
export function lookFromTheme(theme: Theme): Look {
	const dark = theme.dark && convert(theme.dark, fromRgb);
	const light = theme.light && convert(theme.light, fromRgb);
	const palettes = { dark, light };
	const asked = known(SCHEMES, theme.defaultScheme);
	const fallback: Scheme = dark || !light ? 'dark' : 'light';
	const defaultScheme = asked && (palettes[asked] || !(dark || light)) ? asked : fallback;
	const look: Look = { name: theme.name ?? '', defaultScheme };
	const displayFont = known(DISPLAY_FONTS, theme.displayFont);
	const corners = known(CORNERS, theme.corners);

	if (dark) look.dark = dark;

	if (light) look.light = light;

	if (displayFont) look.displayFont = displayFont;

	if (corners) look.corners = corners;

	return look;
}

/** A look as the theme a record keeps, with basedOn when it was copied from another record. */
export function themeFromLook(look: Look, basedOn?: StrongRef): Theme {
	const theme: Theme = { defaultScheme: look.defaultScheme };

	if (look.name) theme.name = look.name;

	for (const scheme of SCHEMES) {
		const palette = look[scheme];

		if (palette) theme[scheme] = convert(palette, toRgb);
	}

	if (look.displayFont) theme.displayFont = look.displayFont;

	if (look.corners) theme.corners = look.corners;

	if (basedOn) theme.basedOn = basedOn;

	return theme;
}

/**
 * What of the profile record doesn't fit its lexicon, since anyone can write one: only its look, which publishing or
 * removing replaces, or the rest of it, which only a profile save fixes. Null when it fits.
 */
export type Misfit = 'look' | 'record' | null;
