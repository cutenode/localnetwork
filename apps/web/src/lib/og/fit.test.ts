import { describe, expect, it } from 'vitest';
import { rightToLeftName } from './cards/fixtures.ts';
import { titleSize } from './fit';

describe('titleSize', () => {
	const box = { width: 640, lines: 2, max: 88, min: 44 };

	it('sets a name that fits at the largest size there', () => {
		expect(titleSize('Neon Tide', box)).toBe(88);
	});

	it('measures the letters, so a name of wide ones is set smaller than one as long of narrow ones', () => {
		const wide = titleSize('MWMWMWMW MWMWMWMW', box);

		expect(wide).toBeLessThan(88);
		expect(titleSize('illilili illilili', box)).toBe(88);
		expect(titleSize('MWMWMWMW', { ...box, lines: 1 })).toBe(wide);
	});

	it('sets a word too wide for a line smaller rather than breaking it', () => {
		const size = titleSize('Supercalifragilistic', box);

		expect(size).toBeLessThan(88);
		expect(size).toBeGreaterThan(44);
		expect(titleSize('Supercalifragilistic', { ...box, lines: 1 })).toBe(size);
	});

	it('gives a name too long for its lines at any size the smallest, where clamp cuts it', () => {
		const name = 'The Extremely Long Named Collective of Late Night Selectors and Friends';

		expect(titleSize(name, box)).toBe(44);
	});

	it('breaks Japanese and Chinese between any two characters, and Korean at its spaces', () => {
		// Twelve characters can't share one line at 88px, but two lines hold them.
		expect(titleSize('夜明けのサウンドシステム', box)).toBe(88);
		expect(titleSize('夜明けのサウンドシステム', { ...box, lines: 1 })).toBeLessThan(88);
		expect(titleSize('네온타이드네온타이드', box)).toBeLessThan(titleSize('네온 타이드 네온 타이드', box));
	});

	it('takes an emoji as one square, however many code points make it', () => {
		expect(titleSize('Neon 👨‍👩‍👧', { ...box, lines: 1 })).toBe(titleSize('Neon 🌊', { ...box, lines: 1 }));
	});

	it('sizes a title by what gets drawn, leaving out a script the cards have no font for', () => {
		expect(titleSize(`Neon Tide ${rightToLeftName}`, box)).toBe(titleSize('Neon Tide', box));
	});
});
