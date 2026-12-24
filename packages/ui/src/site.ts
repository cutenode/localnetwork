/** The heights of a mark's five bars, out of the mark's 20. */
export type MarkBars = readonly [number, number, number, number, number];

/** One color mode's accent for a site, and the ink written on it. */
export type Accent = { accent: string; ink: string };

/**
 * A site in localnetwork, one file each in sites/. A site sets only these: its name, its address, a line on what
 * it's for, its mark (the network's five bars at heights of its own) and its accent in each color mode. Everything
 * else comes from the design system, so every site looks like part of one network.
 */
export type Site = {
	name: string;
	url: string;
	blurb: string;
	bars: MarkBars;
	accent: Record<'dark' | 'light' | 'green', Accent>;
	/** Its place in the switcher, from the top. */
	order: number;
};

const files = import.meta.glob<Site>('./sites/*.ts', { eager: true, import: 'default' });

/** Every site in localnetwork, in the switcher's order. A new site is a new file in sites/. */
export const sites: Site[] = Object.values(files).toSorted((a, b) => a.order - b.order);

/**
 * The style that gives an element with `data-site` the site's accent: every mode's, as `--site-accent-<mode>` and
 * `--site-ink-<mode>`, which theme.css turns into the current mode's accent.
 */
export const siteStyle = ({ accent }: Site) =>
	Object.entries(accent)
		.map(([mode, { accent: color, ink }]) => `--site-accent-${mode}: ${color}; --site-ink-${mode}: ${ink};`)
		.join(' ');
