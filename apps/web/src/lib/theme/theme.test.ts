import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { contrast } from '@localnetwork/ui/contrast.ts';
import {
	completePalette,
	contrastProblems,
	isDark,
	mix,
	nudge,
	PAIRS,
	requiredRoles,
	ROLES,
	SITE_PALETTES,
	type Role
} from './theme.ts';

const hex = fc
	.tuple(fc.nat(255), fc.nat(255), fc.nat(255))
	.map((rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`);

/** Which token each palette role is, as LOC-1220 maps them. */
const TOKEN: Record<Role, string> = {
	background: 'bg',
	surface: 'card',
	border: 'line',
	text: 'fg',
	textMuted: 'muted',
	accent: 'accent',
	onAccent: 'acc-ink',
	accentSoft: 'acc-soft',
	art: 'art'
};

describe('SITE_PALETTES', () => {
	test("are the site's own colors", () => {
		const css = readFileSync(new URL('../../../../../packages/tokens/theme.css', import.meta.url), 'utf8');
		const [dark, light] = css.split('The same tokens with light values');
		const token = (block: string, name: string) => new RegExp(`--color-${name}: (#[0-9a-f]{6});`).exec(block)?.[1];

		for (const role of ROLES) {
			expect(SITE_PALETTES.dark[role], role).toBe(token(dark, TOKEN[role]));
			expect(SITE_PALETTES.light[role], role).toBe(token(light, TOKEN[role]));
		}
	});
});

describe('mix and isDark', () => {
	test('mix goes from one color to the other', () => {
		expect(mix('#000000', '#ffffff', 0)).toBe('#000000');
		expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
		expect(mix('#000000', '#ffffff', 1)).toBe('#ffffff');
	});

	test('a dark background wants light text', () => {
		expect(isDark('#003b6f')).toBe(true);
		expect(isDark('#fff4f8')).toBe(false);
	});
});

describe('requiredRoles', () => {
	test('fills text, accent and text on the accent from the background', () => {
		expect(requiredRoles({ background: '#000000' })).toEqual({
			background: '#000000',
			text: '#f5f7fb',
			accent: '#00e1ff',
			onAccent: '#0a0a0f'
		});
		expect(requiredRoles({ background: '#ffffff' })).toEqual({
			background: '#ffffff',
			text: '#0d0e11',
			accent: '#7c3aed',
			onAccent: '#ffffff'
		});
	});
});

describe('completePalette', () => {
	test('keeps the roles it was given', () => {
		expect(completePalette(SITE_PALETTES.dark)).toEqual(SITE_PALETTES.dark);
	});

	test('muted text worked out from a readable palette reads too', async () => {
		await fc.assert(
			fc.property(hex, hex, (background, text) => {
				fc.pre(contrast(text, background) >= 7);
				const full = completePalette({ background, text, accent: text, onAccent: background });

				expect(contrast(full.textMuted, full.background)).toBeGreaterThanOrEqual(4.5);
				expect(contrast(full.textMuted, full.surface)).toBeGreaterThanOrEqual(4.5);
			})
		);
	});

	test('falls back to the text itself when no faded shade reads', () => {
		const full = completePalette({ background: '#000000', text: '#767676', accent: '#ffffff', onAccent: '#000000' });

		expect(full.textMuted).toBe('#767676');
	});
});

describe('contrastProblems', () => {
	test("the site's own palettes pass", () => {
		expect(contrastProblems({ name: '', defaultScheme: 'dark', ...SITE_PALETTES })).toEqual([]);
	});

	test('lists each failing pair with its ratio, per palette', () => {
		const problems = contrastProblems({
			name: '',
			defaultScheme: 'light',
			light: { background: '#ffffff', text: '#bbbbbb', accent: '#ffee00', onAccent: '#ffffff' }
		});

		expect(problems.map((p) => `${p.scheme} ${p.fg} on ${p.bg}`)).toEqual([
			'light text on background',
			'light text on surface',
			'light textMuted on background',
			'light textMuted on surface',
			'light onAccent on accent',
			'light text on accentSoft',
			'light accent on background',
			'light accent on surface'
		]);
		expect(problems[0].ratio).toBeCloseTo(contrast('#bbbbbb', '#ffffff'), 5);
	});

	test('accent text needs the body text’s 4.5:1 on the page and on cards, since links draw in it', () => {
		const light = { background: '#ffffff', text: '#111111', accent: '#e8478b', onAccent: '#000000' };

		expect(
			contrastProblems({ name: '', defaultScheme: 'light', light }).map(
				(p) => `${p.fg} on ${p.bg} ${p.ratio.toFixed(2)}`
			)
		).toEqual(['accent on background 3.68', 'accent on surface 3.26']);
	});

	test('text on the accent wash counts, since genre chips draw it there', () => {
		const dark = { ...SITE_PALETTES.dark, accentSoft: SITE_PALETTES.dark.text };

		expect(contrastProblems({ name: '', defaultScheme: 'dark', dark }).map((p) => `${p.fg} on ${p.bg}`)).toEqual([
			'text on accentSoft'
		]);
	});

	test('titles on covers only count once the owner picks the art color', () => {
		const palette = { ...SITE_PALETTES.dark, art: undefined };

		expect(contrastProblems({ name: '', defaultScheme: 'dark', dark: palette })).toEqual([]);
		expect(
			contrastProblems({ name: '', defaultScheme: 'dark', dark: { ...palette, art: '#ffffff' } }).map((p) => p.bg)
		).toEqual(['art']);
	});

	test('a palette with no problems really reaches every ratio', async () => {
		// About 1 in 140 random palettes passes every pair, too few for fast-check's skip budget. Moving text and accent to
		// 5:1 on the page, past 4.5:1 so they still pass on the cards mixed toward the text, and text on accent to its
		// ratio, leaves about 1 in 10 passing. The rest are still skipped.
		const readable = fc.tuple(hex, hex, hex, hex).map(([background, text, accent, onAccent]) => {
			const readableAccent = nudge(accent, background, 5);

			return {
				background,
				text: nudge(text, background, 5),
				accent: readableAccent,
				onAccent: nudge(onAccent, readableAccent, 4.55)
			};
		});

		await fc.assert(
			fc.property(readable, (dark) => {
				fc.pre(contrastProblems({ name: '', defaultScheme: 'dark', dark }).length === 0);
				const full = completePalette(dark);

				for (const { fg, bg, min } of PAIRS.filter((p) => p.bg !== 'art'))
					expect(contrast(full[fg], full[bg])).toBeGreaterThanOrEqual(min);
			})
		);
	});
});

describe('nudge', () => {
	test('gives a shade that reaches the ratio', async () => {
		await fc.assert(
			fc.property(hex, hex, fc.constantFrom(3, 4.5), (fg, bg, min) => {
				expect(contrast(nudge(fg, bg, min), bg)).toBeGreaterThanOrEqual(min);
			})
		);
	});

	test('keeps as close to the color as it can', () => {
		expect(nudge('#bbbbbb', '#ffffff', 4.5)).toBe('#747474');
	});

	test('ends at black or white when nothing reaches the ratio', () => {
		expect(nudge('#777777', '#777777', 5)).toBe('#000000');
	});
});
