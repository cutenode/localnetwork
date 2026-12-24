import { BAYER8, groundOf, palette, seedFor } from '#lib/cover/render.ts';
import type { CardColors } from '#lib/types.ts';
import { contrast, stepToward } from '@localnetwork/ui/contrast.ts';
import { UNDRAWABLE } from './drawable.ts';
import { HEX } from './hex.ts';
import { CARD, ink } from './style.ts';

/**
 * The grid a card's generated backdrop is drawn on, like an event's cover: a square every PITCH points, SQUARE points
 * across, so the gap between them reads as a dot screen.
 */
export const PITCH = 10;

export const SQUARE = 8;

/** How many squares fit across and down a card. */
export const COLS = CARD.width / PITCH;

export const ROWS = Math.ceil(CARD.height / PITCH);

/**
 * What a backdrop draws at grid cell `x`, `y`: a color and how strongly, 0 to 1, or null for nothing. A cell is drawn
 * when its strength beats the ordered-dither threshold there, so strength fades a backdrop out in crisp squares the way
 * an event's cover fades.
 */
export type Paint = (x: number, y: number) => readonly [color: string, strength: number] | null;

/** A box on the card, in points. */
export type Box = { left: number; top: number; width: number; height: number };

/**
 * The Svelte context key a backdrop (PixelField) finds the boxes of its card's words and chips under, which render.ts
 * measures by laying the card out once without them.
 */
export const CLEAR = 'og-backdrop-clear';

/** How far a backdrop's squares keep from a box in `clear`, in points. */
const MARGIN = 12;

/** Which grid cells a square of `square` points, MARGIN or nearer to a box in `clear`, would touch. */
function blocked(clear: readonly Box[], square: number) {
	const cells = new Uint8Array(COLS * ROWS);
	const first = (from: number) => Math.max(0, Math.floor((from - MARGIN - square) / PITCH) + 1);
	const last = (to: number, count: number) => Math.min(count, Math.ceil((to + MARGIN) / PITCH));

	for (const { left, top, width, height } of clear) {
		for (let y = first(top); y < last(top + height, ROWS); y++) {
			cells.fill(1, y * COLS + first(left), y * COLS + last(left + width, COLS));
		}
	}

	return cells;
}

/**
 * Calls `draw` with each square `paint` draws across the card, by its top left corner in points, row by row. No square
 * comes within MARGIN of a box in `clear`.
 */
function eachSquare(
	paint: Paint,
	square: number,
	clear: readonly Box[],
	draw: (px: number, py: number, color: string) => void
) {
	// Every backdrop fades out above the footer, so the mark, the name and the domain read the same on every card.
	const fade = Array.from({ length: ROWS }, (_, y) => 1 - ramp(y, ROWS - 18, ROWS - 9));
	const kept = blocked(clear, square);

	for (let y = 0; y < ROWS; y++) {
		for (let x = 0; x < COLS; x++) {
			if (kept[y * COLS + x]) continue;
			const inked = paint(x, y);

			if (inked && inked[1] * fade[y] > BAYER8[(y % 8) * 8 + (x % 8)]) draw(x * PITCH, y * PITCH, inked[0]);
		}
	}
}

/**
 * `paint` across the card as one SVG path a color: each drawn square moves from the last of its color (`m`), so a few
 * thousand of them stay a few tens of kilobytes. No square comes within MARGIN of a box in `clear`. Colors are in the
 * order they're first drawn.
 */
export function pixelPaths(paint: Paint, square = SQUARE, clear: readonly Box[] = []): [color: string, d: string][] {
	const paths = new Map<string, { d: string; x: number; y: number }>();
	const cell = `h${square}v${square}h-${square}z`;

	eachSquare(paint, square, clear, (px, py, color) => {
		const path = paths.get(color);

		if (path) {
			path.d += `m${px - path.x} ${py - path.y}${cell}`;
			[path.x, path.y] = [px, py];
		} else {
			paths.set(color, { d: `M${px} ${py}${cell}`, x: px, y: py });
		}
	});

	return [...paths].map(([color, { d }]) => [color, d]);
}

/** A #rrggbb color's red, green and blue. */
export const rgb = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/**
 * A backdrop as a clip's frame draws it (server/og/loops.ts): CARD's size at a pixel a point, three bytes each, its
 * `ground` (the card's canvas without one) under `paint`'s squares, the same squares pixelPaths draws.
 */
export function pixelFrame(
	paint: Paint,
	{
		ground = ink.canvas,
		square = SQUARE,
		clear = []
	}: { ground?: string; square?: number; clear?: readonly Box[] } = {}
): Uint8Array {
	const frame = new Uint8Array(CARD.width * CARD.height * 3);
	const colors = new Map<string, number[]>();

	// One row of the box by the byte, then copies of it: a frame is drawn 48 times a loop.
	const fill = (left: number, top: number, width: number, height: number, color: string) => {
		const channels = colors.get(color) ?? rgb(color);
		const [r, g, b] = channels;
		const start = (top * CARD.width + left) * 3;

		colors.set(color, channels);

		for (let i = start; i < start + width * 3; i += 3) {
			frame[i] = r;
			frame[i + 1] = g;
			frame[i + 2] = b;
		}

		for (let y = 1; y < height; y++) frame.copyWithin(start + y * CARD.width * 3, start, start + width * 3);
	};

	fill(0, 0, CARD.width, CARD.height, ground);
	eachSquare(paint, square, clear, (px, py, color) => fill(px, py, square, square, color));

	return frame;
}

/** 0 to 1 as `value` goes from `from` to `to`, held at the ends. */
export const ramp = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));

/**
 * How far apart a card's text and its ground must be (WCAG AA for text under 24 points, the cards' smallest being 22),
 * and its backdrop and its ground (AA for what isn't text).
 */
export const TEXT_CONTRAST = 4.5;

export const ACCENT_CONTRAST = 3;

/** Every ink a card writes in straight on its ground. */
const TEXT = [ink.fg, ink.fgSoft, ink.fgMuted, ink.fgSubtle];

/**
 * The look an owner's card colors give, or null without them or when either isn't #rrggbb (a reader keeps any seven
 * characters): the background darkened until every ink in TEXT reads on it, and the accent lightened until it stands out
 * from that, then a deeper and a lighter accent for the backdrops that draw in two or three colors. `adjusted` says
 * whether the background or the accent had to move.
 */
export function cardLook(own: CardColors | null | undefined) {
	if (!own || !HEX.test(own.background) || !HEX.test(own.accent)) return null;
	const [background, accent] = [own.background.toLowerCase(), own.accent.toLowerCase()];

	const ground = stepToward(background, '#000000', (moved) =>
		TEXT.every((words) => contrast(words, moved) >= TEXT_CONTRAST)
	);

	const lit = stepToward(accent, '#ffffff', (moved) => contrast(moved, ground) >= ACCENT_CONTRAST);

	const colors: [string, string, string] = [lit, shade(lit, ground, 0.4), shade(lit, '#ffffff', 0.4)];

	return { ground, colors, adjusted: ground !== background || lit !== accent };
}

/**
 * A record's look: its owner's card colors when it has them (cardLook), or else as its generated cover would have it,
 * the tinted near-black ground and the three track colors its seed picks. The seed, from `key` (a name), is of the
 * letters and numbers a card draws, so a name differing only in what can't be drawn (a flag, a right-to-left script)
 * looks the same as one without it.
 */
export function lookOf(key: string, own?: CardColors | null) {
	const seed = seedFor(key.replace(UNDRAWABLE, '').replace(/[^\p{L}\p{N}]/gu, ''));
	const owned = cardLook(own);

	return owned
		? { seed, ground: owned.ground, colors: owned.colors }
		: { seed, ground: groundOf({ style: 'dither', seed }), colors: palette(seed) };
}

/**
 * What a card's backdrop is drawn from (PixelField): its paint and its ground, and for its clip, its paint `t` of the
 * way round its loop, 0 to 1, where 1 comes back to 0 so the loop has no seam (server/og/loops.ts).
 */
export type Backdrop = { paint: Paint; ground: string; loop?: (t: number) => Paint };

/** What PixelField draws: a backdrop, whose ground may be left to the card's canvas, in squares `square` points across. */
export type Field = Omit<Backdrop, 'ground'> & { ground?: string; square?: number };

/** A Field that goes round, as a clip draws it (server/og/loops.ts). */
export type MovingField = Field & Required<Pick<Field, 'loop'>>;

/**
 * A backdrop a clip draws as `picture` (a data URL) under an SVG at the card's size, a frame at a time: `t` from 0 to 1
 * and back, leaving what's under `clear` as it was at 0. A press kit's photo and its halftone.
 */
export type SvgBackdrop = { picture: string; svg: (t: number, clear: readonly Box[]) => string };

/** What a card hands a clip's renderer (LIFT) as its backdrop. */
export type Lifted = Field | SvgBackdrop;

/** A backdrop that goes round. */
export type MovingBackdrop = MovingField | SvgBackdrop;

/**
 * The Svelte context key a clip's renderer (server/og/render.ts) takes a card's backdrop under, to draw a frame of it at
 * a time: PixelField hands its Field (a press kit its SvgBackdrop) to the function there instead of drawing it, and
 * CardFrame leaves its canvas clear, so what's left is the card's words, chips and drawings.
 */
export const LIFT = 'og-backdrop-lift';

/** `color` mixed `amount` of the way toward `ground`, both #rrggbb: a darker square of it, for depth Bayer can't give. */
export function shade(color: string, ground: string, amount: number) {
	const [from, to] = [rgb(color), rgb(ground)];

	return hex(from.map((value, i) => Math.round(value + (to[i] - value) * amount)));
}

/** Red, green and blue, 0 to 255, as #rrggbb. */
const hex = (values: number[]) => `#${values.map((value) => value.toString(16).padStart(2, '0')).join('')}`;

/** An sRGB channel, 0 to 255, as linear light, 0 to 1. */
const linear = (value: number) =>
	value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4;

/** Linear light, 0 to 1, as an sRGB channel, 0 to 255. */
const encoded = (light: number) =>
	Math.round(255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055));

/**
 * The color two lights of `a` and `b`, both #rrggbb, make where they overlap: each channel added in linear light, as
 * light adds, held at full, and back to sRGB.
 */
export function addLight(a: string, b: string) {
	const [from, to] = [rgb(a), rgb(b)];

	return hex(from.map((value, i) => encoded(Math.min(1, linear(value) + linear(to[i])))));
}
