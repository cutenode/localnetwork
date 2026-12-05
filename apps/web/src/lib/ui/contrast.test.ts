import { describe, expect, test } from 'vitest';
import colors from '../../../../../packages/tokens/colors.json' with { type: 'json' };
import { contrast, onColour } from './contrast.ts';

describe('contrast', () => {
	test('matches the WCAG ratios for black and white', () => {
		expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
		expect(contrast('#ffffff', '#ffffff')).toBe(1);
	});
});

describe('the light palette', () => {
	/**
	 * The light backgrounds DJ data is drawn on: the website's light surfaces (packages/tokens/theme.css: bg, sunken,
	 * card, raised and well), and the HTML mix report's light page, its surfaces and a selected track
	 * (crates/locallibrary/src/mix/report.html, its accent wash over the surface).
	 */
	const backgrounds = [
		'#f4f4f1',
		'#eeeeea',
		'#fafaf8',
		'#ecece8',
		'#ffffff',
		'#f9f9f7',
		'#fcfcfb',
		'#f3f2ef',
		'#e7eff7'
	];

	test('every phrase strip and cue mark stands out at 3:1 or better', () => {
		for (const [role, hex] of Object.entries({ ...colors.phrasesLight, ...colors.cuesLight })) {
			for (const background of backgrounds)
				expect(contrast(hex, background), `${role} on ${background}`).toBeGreaterThanOrEqual(3);
		}
	});

	test('the chorus phrase reads as text at 4.5:1 or better on the light bg, card and well', () => {
		// DateBlock's weekday and the chorus Eyebrow are written in it (theme.css: bg #f4f4f1, card #fafaf8, well #ffffff).
		for (const background of ['#f4f4f1', '#fafaf8', '#ffffff'])
			expect(contrast(colors.phrasesLight.chorus, background), `chorus on ${background}`).toBeGreaterThanOrEqual(4.5);
	});

	test('good, warning and critical read as text at 4.5:1 or better', () => {
		for (const [level, hex] of Object.entries(colors.status.light)) {
			for (const background of backgrounds)
				expect(contrast(hex, background), `${level} on ${background}`).toBeGreaterThanOrEqual(4.5);
		}
	});
});

describe('onColour', () => {
	test('every track colour gets an ink that reads at 4.5:1 or better', () => {
		for (const hex of Object.values(colors.trackColors)) {
			const { background, ink } = onColour(hex);
			expect(contrast(background, ink), hex).toBeGreaterThanOrEqual(4.5);
		}
	});

	test('keeps a colour that already reads, picking the better ink', () => {
		expect(onColour(colors.trackColors.yellow)).toEqual({ background: colors.trackColors.yellow, ink: '#09090b' });
		expect(onColour(colors.trackColors.blue)).toEqual({ background: colors.trackColors.blue, ink: '#f4f4f5' });
	});

	test('darkens purple, which reads with neither ink', () => {
		const { background, ink } = onColour(colors.trackColors.purple);
		expect(background).not.toBe(colors.trackColors.purple);
		expect(ink).toBe('#f4f4f5');
	});
});
