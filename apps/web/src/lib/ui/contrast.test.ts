import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, test } from 'vitest';
import colors from '../../../../../packages/tokens/colors.json' with { type: 'json' };
import { contrast, onColour, stepToward } from '@localnetwork/ui/contrast.ts';
import { sites } from '@localnetwork/ui/sites.ts';

/** The repository's root, for the files these tests read. */
const repo = join(import.meta.dirname, '../../../../..');

/** The website's surfaces in each palette (packages/tokens/theme.css), darkest to lightest in Dark. */
const surfaces = {
	dark: { bg: '#07080d', sunken: '#0b0c12', card: '#12141c', raised: '#161923', well: '#1b1e29' },
	light: { bg: '#f4f4f1', sunken: '#eeeeea', card: '#fafaf8', raised: '#ecece8', well: '#ffffff' }
};

/**
 * The light backgrounds DJ data is drawn on: the website's light surfaces, and the HTML mix report's light page, its
 * surfaces and a selected track (crates/locallibrary/src/mix/report.html, its accent wash over the surface).
 */
const backgrounds = [...Object.values(surfaces.light), '#f9f9f7', '#fcfcfb', '#f3f2ef', '#e7eff7'];

describe('contrast', () => {
	test('matches the WCAG ratios for black and white', () => {
		expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
		expect(contrast('#ffffff', '#ffffff')).toBe(1);
	});
});

describe('stepToward', () => {
	test('moves a color toward another a step at a time until it reads, and leaves one that already does', () => {
		const reads = (hex: string) => contrast(hex, '#000000') >= 10;

		const lit = stepToward('#203040', '#ffffff', reads);

		expect(reads(lit)).toBe(true);
		expect(contrast(lit, '#000000')).toBeLessThan(13);
		expect(stepToward('#e0e0e0', '#ffffff', reads)).toBe('#e0e0e0');
	});
});

describe('the light palette', () => {
	test('every band, phrase strip and cue mark stands out at 3:1 or better', () => {
		// The bands also fill shapes: Mark's bars, localtoolbox's tool tiles, DjStats' tempo bar and TempoChart's line.
		for (const [role, hex] of Object.entries({ ...colors.bandsLight, ...colors.phrasesLight, ...colors.cuesLight })) {
			for (const background of backgrounds)
				expect(contrast(hex, background), `${role} on ${background}`).toBeGreaterThanOrEqual(3);
		}
	});

	test('a hot cue label reads at 4.5:1 or better on every surface', () => {
		// HotCues and the tool deck letter their cues in it.
		for (const background of Object.values(surfaces.light))
			expect(contrast(colors.hotCueTextLight, background), `hot cue label on ${background}`).toBeGreaterThanOrEqual(
				4.5
			);
	});

	test('a picked cue keeps its white label at 4.5:1 or better', () => {
		// The picked pad and flag fill with the cue's color under fg-inverse, white in the light palette (theme.css).
		for (const fill of [colors.hotCueTextLight, colors.trackColorsLight.aqua])
			expect(contrast('#ffffff', fill), `white on ${fill}`).toBeGreaterThanOrEqual(4.5);
	});

	test('every text use of a band reads at 4.5:1 or better on every surface', () => {
		// Each file of the site and the design system that writes in a band.
		const uses = [join(repo, 'apps/web/src'), join(repo, 'packages/ui/src')]
			.flatMap((dir) =>
				readdirSync(dir, { recursive: true, withFileTypes: true })
					// Files only: each stories file's screenshots sit in a folder named like it.
					.filter((entry) => entry.isFile() && /\.(svelte|ts)$/.test(entry.name) && !entry.name.endsWith('.test.ts'))
					.map((entry) => join(entry.parentPath, entry.name))
			)
			.flatMap((file) =>
				[...readFileSync(file, 'utf8').matchAll(/text-band-([a-z]+)/g)].map(
					([, band]) => `${relative(repo, file)} ${band}`
				)
			)
			.sort();

		// Eyebrow's tones, and SideMark's DJs side (its mark, the /for door's name, the crumb). A new use joins this list
		// once it reads on every surface.
		expect(uses).toEqual([
			'apps/web/src/lib/components/landing/SideMark.svelte low',
			'packages/ui/src/Eyebrow.svelte high',
			'packages/ui/src/Eyebrow.svelte low',
			'packages/ui/src/Eyebrow.svelte mid'
		]);

		for (const [band, hex] of Object.entries(colors.bandsLight)) {
			for (const use of uses.filter((one) => one.endsWith(` ${band}`))) {
				for (const background of Object.values(surfaces.light))
					expect(contrast(hex, background), `${use} on ${background}`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	test('good, warning and critical read as text at 4.5:1 or better', () => {
		for (const [level, hex] of Object.entries(colors.status.light)) {
			for (const background of backgrounds)
				expect(contrast(hex, background), `${level} on ${background}`).toBeGreaterThanOrEqual(4.5);
		}
	});
});

describe('an Eyebrow tone', () => {
	// Eyebrow writes its label in one, and DateBlock its weekday, on the surfaces they sit on: bg, sunken and card in
	// Dark, bg, card and well in Light. Some tones fall under 4.5:1 on the Dark well and the Light sunken and raised
	// surfaces, so Eyebrow.svelte's doc keeps them off those (LOC-1296).
	const grounds = {
		dark: [surfaces.dark.bg, surfaces.dark.sunken, surfaces.dark.card],
		light: [surfaces.light.bg, surfaces.light.card, surfaces.light.well]
	};

	const { bands, bandsLight, phrases, phrasesLight, trackColors, trackColorsLight } = colors;

	const tones = {
		dark: { low: bands.low, mid: bands.mid, high: bands.high, chorus: phrases.chorus, aqua: trackColors.aqua },
		light: { ...bandsLight, chorus: phrasesLight.chorus, aqua: trackColorsLight.aqua }
	};

	test('reads as text at 4.5:1 or better where it sits, in both palettes', () => {
		for (const palette of ['dark', 'light'] as const) {
			for (const [tone, hex] of Object.entries(tones[palette])) {
				for (const surface of grounds[palette])
					expect(contrast(hex, surface), `${palette} ${tone} on ${surface}`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});
});

describe('a status pill', () => {
	// StatusPill and DraftStatus write each level on a 15% fill of itself (`bg-good/15 text-good`), on any surface.
	const grounds = { dark: Object.values(surfaces.dark), light: backgrounds };

	test('reads at 4.5:1 or better on its own fill, in both palettes', () => {
		for (const palette of ['dark', 'light'] as const) {
			for (const [level, hex] of Object.entries(colors.status[palette])) {
				for (const surface of grounds[palette]) {
					const fill = over(hex, 0.15, surface);
					expect(contrast(hex, fill), `${palette} ${level} on ${fill}`).toBeGreaterThanOrEqual(4.5);
				}
			}
		}
	});
});

describe('onColour', () => {
	test('every track color gets an ink that reads at 4.5:1 or better', () => {
		for (const hex of Object.values(colors.trackColors)) {
			const { background, ink } = onColour(hex);
			expect(contrast(background, ink), hex).toBeGreaterThanOrEqual(4.5);
		}
	});

	test('keeps a color that already reads, picking the better ink', () => {
		expect(onColour(colors.trackColors.yellow)).toEqual({ background: colors.trackColors.yellow, ink: '#09090b' });
		expect(onColour(colors.trackColors.blue)).toEqual({ background: colors.trackColors.blue, ink: '#f4f4f5' });
	});

	test('darkens purple, which reads with neither ink', () => {
		const { background, ink } = onColour(colors.trackColors.purple);
		expect(background).not.toBe(colors.trackColors.purple);
		expect(ink).toBe('#f4f4f5');
	});
});

// Helpers

/** `hex` at `alpha` over `surface`, composited in sRGB as the browser draws Tailwind's `bg-good/15`. */
const over = (hex: string, alpha: number, surface: string) =>
	`#${[1, 3, 5]
		.map((i) =>
			Math.round(alpha * parseInt(hex.slice(i, i + 2), 16) + (1 - alpha) * parseInt(surface.slice(i, i + 2), 16))
		)
		.map((v) => v.toString(16).padStart(2, '0'))
		.join('')}`;

// Green's tokens as theme.css writes them, laid over Dark's data colors, which it keeps but for the ones it lightens.
const css = readFileSync(join(repo, 'packages/ui/src/theme.css'), 'utf8');

const block = css.slice(css.indexOf('@variant green {'));

const green = Object.fromEntries(
	[...block.slice(0, block.indexOf('}')).matchAll(/--color-([a-z-]+): (#[0-9a-f]{6})/g)].map(([, name, hex]) => [
		name,
		hex
	])
);

/** Green's surfaces, darkest to lightest. */
const ground = [green.bg, green.sunken, green.card, green.raised, green.well];

describe('the green palette', () => {
	/** Each color as Green draws it: its own value where it has one, Dark's otherwise. */
	const named = (prefix: string, set: Record<string, string>) =>
		Object.entries(set).map(([name, hex]) => [`${prefix}-${name}`, green[`${prefix}-${name}`] ?? hex] as const);

	const bands = named('band', { low: colors.bands.low, mid: colors.bands.mid, high: colors.bands.high });

	test('every text step and the accent read at 4.5:1 or better on every surface', () => {
		for (const name of ['fg', 'fg-soft', 'muted', 'fg-subtle', 'accent']) {
			for (const surface of ground)
				expect(contrast(green[name], surface), `${name} on ${surface}`).toBeGreaterThanOrEqual(4.5);
		}

		expect(contrast(green['acc-ink'], green.accent), 'acc-ink on accent').toBeGreaterThanOrEqual(4.5);
	});

	test('every band, phrase and cue mark stands out at 3:1 or better on every surface', () => {
		for (const [role, hex] of [...bands, ...named('phrase', colors.phrases), ...named('cue', colors.cues)]) {
			for (const surface of ground) expect(contrast(hex, surface), `${role} on ${surface}`).toBeGreaterThanOrEqual(3);
		}
	});

	test('a band, an eyebrow tone, a hot cue label and every status read as text at 4.5:1 or better on every surface', () => {
		const text = [
			...bands,
			...named('phrase', { chorus: colors.phrases.chorus }),
			...named('track', { aqua: colors.trackColors.aqua }),
			...named('cue-hot', { text: colors.cues.hot }),
			...named('', colors.status.dark).map(([role, hex]) => [role.slice(1), green[role.slice(1)] ?? hex] as const)
		];

		for (const [role, hex] of text) {
			for (const surface of ground) expect(contrast(hex, surface), `${role} on ${surface}`).toBeGreaterThanOrEqual(4.5);
		}
	});

	test("a date's weekday reads at 4.5:1 or better on every surface, in a hue well away from the accent's", () => {
		// Green points the weekday at one of its own colors (theme.css), so it doesn't read as a link.
		const [, source = ''] = block.slice(0, block.indexOf('}')).match(/--color-weekday: var\(--color-([a-z-]+)\)/) ?? [];
		const weekday = green[source];

		for (const surface of ground)
			expect(contrast(weekday, surface), `weekday on ${surface}`).toBeGreaterThanOrEqual(4.5);
		expect(hueGap(weekday, green.accent)).toBeGreaterThanOrEqual(60);
	});
});

/** How far apart two colors' hues sit on the color wheel, in degrees. */
function hueGap(a: string, b: string) {
	const gap = Math.abs(hue(a) - hue(b));

	return Math.min(gap, 360 - gap);
}

/** A #rrggbb color's hue, in degrees. */
function hue(hex: string) {
	const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
	const max = Math.max(r, g, b);
	const span = max - Math.min(r, g, b);

	if (span === 0) return 0;

	const sector = max === r ? (g - b) / span : max === g ? (b - r) / span + 2 : (r - g) / span + 4;

	return (sector * 60 + 360) % 360;
}

describe("a site's accent", () => {
	// The accent is the site's links, focus rings and primary buttons, so it reads as text on every surface of its mode,
	// and its ink reads on it, as the website's own accent does.
	const grounds = { dark: Object.values(surfaces.dark), light: Object.values(surfaces.light), green: ground };

	test('reads at 4.5:1 or better on every surface, with its ink at 4.5:1 or better on it, in every mode', () => {
		for (const site of sites) {
			for (const mode of ['dark', 'light', 'green'] as const) {
				const { accent, ink } = site.accent[mode];

				for (const surface of grounds[mode])
					expect(contrast(accent, surface), `${site.name} ${mode} on ${surface}`).toBeGreaterThanOrEqual(4.5);
				expect(contrast(ink, accent), `${site.name} ${mode} ink`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});
});
