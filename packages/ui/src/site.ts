/** The heights of a mark's five bars, out of the mark's 20: each short (8), middle (14) or tall (20). */
export type MarkBars = readonly [number, number, number, number, number];

/** The color modes a site has an accent for. */
export const modes = ['dark', 'light', 'green'] as const;

export type Mode = (typeof modes)[number];

/** One color mode's accent for a site, and the ink written on it. */
export type Accent = { accent: string; ink: string };

/** A mark's bar lengths. */
export type Length = 'short' | 'middle' | 'tall';

/** Each of a mark's five bars' colors, in every mode. */
export type MarkColors = Record<Mode, readonly string[]>;

/**
 * A site in localnetwork, one file each in sites/. A site sets only these: its name, its address, a line on what
 * it's for, its mark and its accent in each color mode. Everything else comes from the design system, so every site
 * looks like part of one network.
 *
 * The mark is the network's five bars at heights of the site's own, in three lengths. `logo` names the site whose
 * accent each length is drawn in: a site's tall bars are its own, and the others two other sites', so every mark
 * carries the network's colors in the current mode.
 */
export type Site = {
	name: string;
	url: string;
	blurb: string;
	bars: MarkBars;
	logo: Record<Length, string>;
	accent: Record<Mode, Accent>;
	/** Its place in the switcher, from the top. */
	order: number;
};

const files = import.meta.glob<Site>('./sites/*.ts', { eager: true, import: 'default' });

/** Every site in localnetwork, in the switcher's order. A new site is a new file in sites/. */
export const sites: Site[] = Object.values(files).toSorted((a, b) => a.order - b.order);

/** The length a bar's height draws: 8 is short, 14 middle, and the rest tall (site.test.ts holds them to 8, 14 and 20). */
export const lengthOf = (height: number): Length => (height === 8 ? 'short' : height === 14 ? 'middle' : 'tall');

/** Each bar of `site`'s mark in the accent of the site its length names, in every mode. */
export function markColors({ bars, logo }: Site): MarkColors {
	const accentOf = (name: string, mode: Mode) => {
		const site = sites.find((each) => each.name === name);

		if (site === undefined) throw new Error(`No site is named ${name}`);

		return site.accent[mode].accent;
	};

	const drawn = (mode: Mode) => bars.map((height) => accentOf(logo[lengthOf(height)], mode));

	return { dark: drawn('dark'), light: drawn('light'), green: drawn('green') };
}

/**
 * The style that gives an element with `data-site` the site's accent: every mode's, as `--site-accent-<mode>` and
 * `--site-ink-<mode>`, which theme.css turns into the current mode's accent.
 */
export const siteStyle = ({ accent }: Site) =>
	Object.entries(accent)
		.map(([mode, { accent: color, ink }]) => `--site-accent-${mode}: ${color}; --site-ink-${mode}: ${ink};`)
		.join(' ');
