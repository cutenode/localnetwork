import * as fc from 'fast-check';
import { assert, describe, expect, it } from 'vitest';
import { contrast } from '@localnetwork/ui/contrast.ts';
import {
	ACCENT_CONTRAST,
	addLight,
	cardLook,
	COLS,
	lookOf,
	pixelFrame,
	pixelPaths,
	ramp,
	ROWS,
	TEXT_CONTRAST
} from './pixels';
import { CARD, ink } from './style.ts';

describe('pixelPaths', () => {
	it('draws nothing for an empty paint', () => {
		expect(pixelPaths(() => null)).toEqual([]);
	});

	it('draws each color as one path, moving from one square of it to the next', () => {
		const paths = pixelPaths((x, y) => (y === 0 && x < 3 ? [x === 1 ? 'b' : 'a', 1] : null), 8);

		expect(paths).toEqual([
			['a', 'M0 0h8v8h-8zm20 0h8v8h-8z'],
			['b', 'M10 0h8v8h-8z']
		]);
	});

	it('draws more of a backdrop the stronger it is, and none above the footer', () => {
		const count = (strength: number, row: number) =>
			pixelPaths((_, y) => (y === row ? ['a', strength] : null))[0]?.[1].split('z').length - 1 || 0;

		expect(count(0.25, 0)).toBeLessThan(count(0.75, 0));
		expect(count(1, 0)).toBe(COLS);
		expect(count(1, ROWS - 1)).toBe(0);
	});

	it('keeps every square a margin clear of a box of words, and draws right up to it', () => {
		const words = { left: 100, top: 0, width: 50, height: 8 };
		const [[, d]] = pixelPaths((_, y) => (y === 0 ? ['a', 1] : null), 8, [words]);

		const moves = [...d.matchAll(/[Mm](-?\d+) /g)].map(([, move]) => Number(move));
		const lefts = moves.map((_, i) => moves.slice(0, i + 1).reduce((sum, move) => sum + move, 0));

		const gap = (left: number) => Math.max(words.left - (left + 8), left - (words.left + words.width));

		expect(lefts.every((left) => gap(left) >= 12)).toBe(true);
		expect(lefts).toContain(80);
		expect(lefts).toContain(170);
	});
});

describe('pixelFrame', () => {
	/** The color of the pixel at `x`, `y`, as #rrggbb. */
	const at = (frame: Uint8Array, x: number, y: number) =>
		`#${[...frame.subarray((y * CARD.width + x) * 3, (y * CARD.width + x) * 3 + 3)].map((c) => c.toString(16).padStart(2, '0')).join('')}`;

	it("draws pixelPaths' squares over its ground, a pixel a point", () => {
		const frame = pixelFrame((x, y) => (x === 1 && y === 0 ? ['#ff0080', 1] : null), { ground: '#102030' });

		expect(frame).toHaveLength(CARD.width * CARD.height * 3);
		expect([at(frame, 10, 0), at(frame, 17, 7)]).toEqual(['#ff0080', '#ff0080']);
		expect([at(frame, 9, 0), at(frame, 18, 0), at(frame, 10, 8), at(frame, 0, 0)]).toEqual(Array(4).fill('#102030'));
	});

	it("lies on the card's canvas without a ground, and keeps a margin clear of a box of words", () => {
		const frame = pixelFrame((_, y) => (y === 0 ? ['#ffffff', 1] : null), {
			square: 4,
			clear: [{ left: 100, top: 0, width: 50, height: 8 }]
		});

		expect([at(frame, 80, 0), at(frame, 83, 0)]).toEqual(['#ffffff', '#ffffff']);
		expect([at(frame, 84, 0), at(frame, 90, 0), at(frame, 120, 0)]).toEqual(Array(3).fill(ink.canvas));
	});
});

describe('ramp', () => {
	it('goes from 0 to 1 between its ends and holds past them', () => {
		expect([ramp(-1, 0, 10), ramp(5, 0, 10), ramp(20, 0, 10)]).toEqual([0, 0.5, 1]);
	});
});

describe('lookOf', () => {
	it('gives a name the same ground and colors every time, as its cover would', () => {
		expect(lookOf('Neon Tide')).toEqual(lookOf('Neon Tide'));
		expect(lookOf('Neon Tide').colors).toHaveLength(3);
		expect(lookOf('Neon Tide').ground).toMatch(/^#[0-9a-f]{6}$/);
	});

	it("looks past what a card can't draw, so a flag or a right-to-left script leaves a name's look as it was", () => {
		expect(lookOf('Ferrule 🇺🇸')).toEqual(lookOf('Ferrule'));
		expect(lookOf('Ferrule نيون')).toEqual(lookOf('Ferrule'));
		expect(lookOf('Ferrule')).not.toEqual(lookOf('Kiln'));
	});
});

describe('addLight', () => {
	it('adds two lights in linear light, as light mixes, not as paint or a screen blend would', () => {
		expect(addLight('#ff0000', '#00ff00')).toBe('#ffff00');
		// Screen gives #c0c0c0 and adding the sRGB values gives #ffffff.
		expect(addLight('#808080', '#808080')).toBe('#b0b0b0');
		expect(addLight('#000000', '#0a0a0a')).toBe('#0a0a0a');
		expect(addLight('#ffffff', '#ffffff')).toBe('#ffffff');
	});
});

describe('cardLook', () => {
	const hex = fc.integer({ min: 0, max: 0xffffff }).map((n) => `#${n.toString(16).padStart(6, '0')}`);

	it('gives any two colors a ground every ink on the card reads on, and an accent that stands out from it', async () => {
		await fc.assert(
			fc.property(hex, hex, (background, accent) => {
				const look = cardLook({ background, accent });

				assert(look);
				const { ground, colors } = look;

				for (const text of [ink.fg, ink.fgSoft, ink.fgMuted, ink.fgSubtle])
					expect(contrast(text, ground)).toBeGreaterThanOrEqual(TEXT_CONTRAST);
				expect(contrast(colors[0], ground)).toBeGreaterThanOrEqual(ACCENT_CONTRAST);
				expect(colors.every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
			})
		);
	});

	it('keeps a pair that already reads as it was, in lowercase', () => {
		expect(cardLook({ background: '#101820', accent: '#FF8800' })).toMatchObject({
			ground: '#101820',
			colors: ['#ff8800', expect.any(String), expect.any(String)],
			adjusted: false
		});
	});

	it('darkens a light background and lightens an accent lost on it, and says so', () => {
		const look = cardLook({ background: '#f4e4c8', accent: '#000000' });

		expect(look?.adjusted).toBe(true);
		expect(look?.ground).not.toBe('#f4e4c8');
		expect(look?.colors[0]).not.toBe('#000000');
	});

	it('is null without colors, or when either is not #rrggbb, which another app could write', () => {
		expect(cardLook(undefined)).toBeNull();
		expect(cardLook(null)).toBeNull();
		expect(cardLook({ background: '#12345g', accent: '#ff8800' })).toBeNull();
		expect(cardLook({ background: '#101820', accent: 'red    ' })).toBeNull();
	});
});

describe('lookOf with card colors', () => {
	const own = { background: '#101820', accent: '#ff8800' };

	it('is the look its name gives without them', () => {
		expect(lookOf('Neon Tide', undefined)).toEqual(lookOf('Neon Tide'));
		expect(lookOf('Neon Tide', null)).toEqual(lookOf('Neon Tide'));
		expect(lookOf('Neon Tide', { background: 'nope', accent: 'nope' })).toEqual(lookOf('Neon Tide'));
	});

	it('draws in them, keeping the seed its name gives', () => {
		const look = lookOf('Neon Tide', own);

		expect(look.ground).toBe('#101820');
		expect(look.colors[0]).toBe('#ff8800');
		expect(look.seed).toBe(lookOf('Neon Tide').seed);
	});
});
