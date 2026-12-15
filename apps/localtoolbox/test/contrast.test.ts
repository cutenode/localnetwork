// Every colour the extension writes words or draws a tool's icon in, against
// what it writes them on, at WCAG AA's 4.5:1, in the light theme and the dark
// one.
//
// jsdom lays nothing out and paints nothing, so axe's colour-contrast rule
// can't run in the panels' audits (a11y.test.ts). What it would measure comes
// from a few places, and each is read here as written: the theme's tokens
// (packages/tokens), the tools' tiles, the content script's stylesheet, and the
// badges' colours.
// @vitest-environment node
import { describe, it, expect } from 'vitest';
import Color from 'colorjs.io';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NETWORKS, linksOf } from '../src/tools/artists/profiles.ts';
import { SEARCH_SITES } from '../src/lib/search-sites.ts';
import { inkOn } from '../src/lib/tool-tile.ts';
import { TOOLS } from '../src/lib/tools.ts';

const read = (path: string) => readFileSync(resolve(import.meta.dirname, '..', path), 'utf8');

const ratio = (a: string, b: string) => new Color(a).contrast(new Color(b), 'WCAG21');

/** The `--color-*` values in the first block after `opener`. */
function tokens(css: string, opener: string) {
	const start = css.indexOf(opener);

	if (start === -1) throw new Error(`no ${opener}`);
	const block = css.slice(start, css.indexOf('}', start));

	return Object.fromEntries(
		[...block.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex])
	);
}

const theme = read('../../packages/tokens/theme.css');

const data = read('../../packages/tokens/data-colors.css');

// Light values override dark ones, so the light palette is the dark one with
// the light block laid over it.
const dark = { ...tokens(theme, '@theme {'), ...tokens(data, '@theme {') };

const light = { ...dark, ...tokens(theme, '@variant light {'), ...tokens(data, '@variant light {') };

/** What text is written in: the text steps, the accent, and the status colours. */
const INKS = ['fg', 'fg-soft', 'muted', 'fg-subtle', 'accent', 'good', 'warning', 'critical'];

/** What it is written on: every surface, darkest to lightest. */
const SURFACES = ['bg', 'sunken', 'card', 'raised', 'well'];

type Matrix = number[][];

// Machado, Oliveira and Fernandes (2009) at full severity, applied to linear RGB: how a colour looks to someone
// without red (protan), green (deutan) or blue (tritan) cones.
const VISION = {
	protan: [
		[0.152286, 1.052583, -0.204868],
		[0.114503, 0.786281, 0.099216],
		[-0.003882, -0.048116, 1.051998]
	],
	deutan: [
		[0.367322, 0.860646, -0.227968],
		[0.280085, 0.672501, 0.047413],
		[-0.01182, 0.04294, 0.968881]
	],
	tritan: [
		[1.255528, -0.076749, -0.178779],
		[-0.078411, 0.930809, 0.147602],
		[0.004733, 0.691367, 0.3039]
	]
} satisfies Record<string, Matrix>;

/** `hex` as someone whose vision `matrix` describes sees it. */
function seenWith(matrix: Matrix, hex: string) {
	const [r, g, b] = new Color(hex).to('srgb-linear').coords.map((c) => c ?? 0);

	const row = (index: number) => {
		const [x, y, z] = matrix[index];

		return Math.min(1, Math.max(0, x * r + y * g + z * b));
	};

	return new Color('srgb-linear', [row(0), row(1), row(2)]).to('srgb').toString({ format: 'hex' });
}

describe.each([
	['dark', dark],
	['light', light]
])('the %s theme', (_name, palette) => {
	it('reads every text colour at 4.5:1 or better on every surface', () => {
		for (const ink of INKS) {
			for (const surface of SURFACES) {
				expect(ratio(palette[ink], palette[surface]), `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	it('reads the inverse text on the main text colour and on good and critical', () => {
		for (const ground of ['fg', 'good', 'critical']) {
			expect(ratio(palette['fg-inverse'], palette[ground]), ground).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('draws every tool tile’s icon at 4.5:1 or better on its tone', () => {
		const colour = (name: string) => (name === 'black' ? '#000000' : palette[name]);

		for (const { id, tone } of TOOLS) {
			const ink = inkOn(tone).replace('text-', '');
			expect(ratio(colour(ink), colour(tone.replace('bg-', ''))), id).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('reads acc-ink on the accent, and titles on art, at 4.5:1 or better', () => {
		expect(ratio(palette['acc-ink'], palette.accent)).toBeGreaterThanOrEqual(4.5);
		expect(ratio(palette.fg, palette.art)).toBeGreaterThanOrEqual(4.5);
	});

	it('reads the accent on its own soft wash at 4.5:1 or better, as status pills write it', () => {
		expect(ratio(palette.accent, palette['acc-soft'])).toBeGreaterThanOrEqual(4.5);
	});

	// The website's StatusPill and DraftStatus write each status colour on a 15% wash of itself.
	it('reads each status colour on its own 15% wash at 4.5:1 or better', () => {
		for (const tone of ['good', 'warning', 'critical']) {
			for (const ground of SURFACES) {
				const wash = new Color(palette[ground]).mix(palette[tone], 0.15, { space: 'srgb' }).toString({ format: 'hex' });
				expect(ratio(palette[tone], wash), `${tone} on ${ground}`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	// A notice is a fainter wash that holds body text and links. Darker status colours darken it too, and Light's
	// accent has little room on raised, so the wash has to stay faint enough for both.
	it.each([
		['notice', 'warning'],
		['notice-ok', 'good'],
		['notice-error', 'critical']
	])('reads text and links on a %s at 4.5:1 or better', (utility, tone) => {
		const share = theme.match(new RegExp(`@utility ${utility} \\{[^}]*bg-${tone}/(\\d+)`));

		expect(share, `${utility}'s wash`).not.toBeNull();

		for (const ground of SURFACES) {
			const wash = new Color(palette[ground])
				.mix(palette[tone], Number(share![1]) / 100, { space: 'srgb' })
				.toString({ format: 'hex' });

			for (const ink of ['fg', 'fg-soft', 'muted', 'fg-subtle', 'accent'])
				expect(ratio(palette[ink], wash), `${ink} on ${utility} over ${ground}`).toBeGreaterThanOrEqual(4.5);
		}
	});

	// btn-primary hovers to a solid mix toward fg: a see-through accent lets Light's page show through.
	it('reads acc-ink on a hovered primary button at 4.5:1 or better', () => {
		const hover = theme.match(
			/@utility btn-primary \{[^}]*hover:bg-\[color-mix\(in_oklab,var\(--color-accent\)_(\d+)%,var\(--color-fg\)\)\]/
		);

		expect(hover, 'btn-primary hovers to a mix of the accent and fg').not.toBeNull();

		const share = Number(hover![1]) / 100;

		const hovered = new Color(palette.accent)
			.mix(palette.fg, 1 - share, { space: 'oklab' })
			.to('srgb')
			.toString({ format: 'hex' });

		expect(ratio(palette['acc-ink'], hovered)).toBeGreaterThanOrEqual(4.5);
	});

	// WCAG 1.4.11: a focus ring, a checked box or a filled button has to stand out from the page at 3:1.
	it.each(Object.entries(VISION))('shows the accent on the page at 3:1 or better with %s vision', (_vision, matrix) => {
		expect(ratio(palette.accent, palette.bg)).toBeGreaterThanOrEqual(3);
		expect(ratio(seenWith(matrix, palette.accent), seenWith(matrix, palette.bg))).toBeGreaterThanOrEqual(3);
	});
});

describe('the content script on SoundCloud', () => {
	const css = read('content.css').replace(/\/\*[\s\S]*?\*\//g, '');

	/** A declaration of the rule whose selector list has `selector` in it, as written. */
	function written(selector: string, property: string) {
		for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
			if (!selectors.split(',').some((one) => one.trim() === selector)) continue;
			const value = body.match(new RegExp(`(?:^|;|\\s)${property}:\\s*([^;]+);`))?.[1];

			if (value) return value.trim();
		}

		throw new Error(`no ${property} for ${selector}`);
	}

	/** The palette colors the sheet copies, by token name: `--tbx-color-fg` is `fg`. */
	const copied: Record<string, string> = Object.fromEntries(
		[...css.matchAll(/--tbx-color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map(([, name, hex]) => [name, hex])
	);

	/** A color the sheet writes, with its copied tokens filled in and a `color-mix()` mixed. */
	function colorOf(value: string): string {
		const filled = value.replace(/var\(--tbx-color-([a-z-]+)\)/g, (_all, name: string) => {
			if (!copied[name]) throw new Error(`no --tbx-color-${name}`);

			return copied[name];
		});

		const mix = filled.match(/^color-mix\(in oklab, (\S+) (\d+)%, (\S+)\)$/);

		if (!mix) return filled;

		return new Color(mix[1])
			.mix(mix[3], 1 - Number(mix[2]) / 100, { space: 'oklab' })
			.to('srgb')
			.toString({ format: 'hex' });
	}

	const declared = (selector: string, property: string) => colorOf(written(selector, property));

	// The queue button keeps the green it already had: its color isn't part of
	// LOC-329, and no token matches it (#00af73, against track-green #3cc850 and
	// good #78de8c). Its green, ink and hover are the only colors of its own.
	const queueGreen = ['oklch(0.66 0.16 162)', 'oklch(0.16 0.02 162)', 'oklch(0.72 0.16 162)'];

	// The sheet can't import the tokens, so it copies the ones it uses, and
	// writes no color of its own beside them but the queue button's green.
	it('copies its colors from the shared palette', () => {
		expect(Object.keys(copied).length).toBeGreaterThan(0);

		for (const [name, hex] of Object.entries(copied)) expect(hex, name).toBe(dark[name]);

		expect(queueGreen.reduce((rest, green) => rest.replaceAll(green, ''), css)).not.toMatch(/oklch\(/);
	});

	// WCAG 1.4.11: the download button sits in SoundCloud's white rows, so its
	// ring has to stand out from the page and from the button it rings.
	it('rings a focused download button at 3:1 or better on the page and on the button', () => {
		const ring = colorOf(written('.tbx-dl:focus-visible', 'outline').replace(/^\S+ solid /, ''));

		expect(ratio(ring, '#ffffff')).toBeGreaterThanOrEqual(3);
		expect(ratio(ring, declared('.tbx-dl.tbx-dl', 'background'))).toBeGreaterThanOrEqual(3);
	});

	// A see-through pill sits on cover art, which can be anything, so it is
	// laid over white and over black and read on both.
	const over = (colour: string, ground: string) => {
		const top = new Color(colour).to('srgb');
		const base = new Color(ground).to('srgb');

		const [r, g, b] = top.coords.map((c, i) => (c ?? 0) * top.alpha + (base.coords[i] ?? 0) * (1 - top.alpha));

		return `color(srgb ${r} ${g} ${b})`;
	};

	it.each([
		['the download button', '.tbx-dl.tbx-dl', '.tbx-dl.tbx-dl'],
		['the download button, hovered', '.tbx-dl:hover', '.tbx-dl:hover'],
		['the queue button', '.tbx-queue.tbx-queue', '.tbx-queue.tbx-queue'],
		['the queue button, hovered', '.tbx-queue.tbx-queue:hover', '.tbx-queue.tbx-queue'],
		[
			'the queue button, hovered to unqueue',
			".tbx-queue.tbx-queue[data-state$=':yes']:hover",
			".tbx-queue.tbx-queue[data-state$=':yes']:hover"
		],
		['the downloaded pill', '.tbx-mark__pill', '.tbx-mark__pill'],
		['the no link pill', '.tbx-mark--nodl .tbx-mark__pill', '.tbx-mark--nodl .tbx-mark__pill'],
		['the followed note', '.tbx-status.tbx-status.tbx-status--shown', '.tbx-status.tbx-status.tbx-status--shown']
	])('reads %s at 4.5:1 or better', (_name, backgroundOf, colourOf) => {
		const ink = declared(colourOf, 'color');

		for (const art of ['#ffffff', '#000000']) {
			const ground = over(declared(backgroundOf, 'background'), art);
			expect(ratio(ink, ground), `on ${art}`).toBeGreaterThanOrEqual(4.5);
		}
	});
});

describe('the badges', () => {
	it('reads every network’s letters at 4.5:1 or better', () => {
		// A stored link is a web address, so the email badge comes from an address in the bio.
		const links = linksOf({
			at: 1,
			links: Object.keys(NETWORKS)
				.filter((id) => id !== 'email')
				.map((id) => ({ network: id, url: `https://links.example/${id}` })),
			bio: 'someone@example.org'
		});

		expect(links.map((link) => link.network).sort()).toEqual(Object.keys(NETWORKS).sort());

		for (const { network, style } of links) {
			const [, background, color] = style.match(/^background:(#[0-9a-f]+);color:(#[0-9a-f]+)$/)!;
			expect(ratio(color, background), network).toBeGreaterThanOrEqual(4.5);
		}
	});

	it('reads every search site’s letters at 4.5:1 or better', () => {
		expect(SEARCH_SITES.length).toBeGreaterThan(0);

		for (const site of SEARCH_SITES) expect(ratio(site.color, site.background), site.id).toBeGreaterThanOrEqual(4.5);
	});
});
