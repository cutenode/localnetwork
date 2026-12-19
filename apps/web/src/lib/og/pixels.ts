import { BAYER8, groundOf, palette, seedFor } from '#lib/cover/render.ts';
import type { CardColors } from '#lib/types.ts';
import { contrast, stepToward } from '#lib/ui/contrast.ts';
import { UNDRAWABLE } from './drawable.ts';
import { CARD, ink as text } from './style.ts';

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
 * `paint` across the card as one SVG path a color: each drawn square moves from the last of its color (`m`), so a few
 * thousand of them stay a few tens of kilobytes. No square comes within MARGIN of a box in `clear`. Colors are in the
 * order they're first drawn.
 */
export function pixelPaths(paint: Paint, square = SQUARE, clear: readonly Box[] = []): [color: string, d: string][] {
	// Every backdrop fades out above the footer, so the mark, the name and the domain read the same on every card.
	const fade = Array.from({ length: ROWS }, (_, y) => 1 - ramp(y, ROWS - 18, ROWS - 9));
	const kept = blocked(clear, square);
	const paths = new Map<string, { d: string; x: number; y: number }>();
	const cell = `h${square}v${square}h-${square}z`;

	for (let y = 0; y < ROWS; y++) {
		for (let x = 0; x < COLS; x++) {
			if (kept[y * COLS + x]) continue;
			const ink = paint(x, y);

			if (!ink || ink[1] * fade[y] <= BAYER8[(y % 8) * 8 + (x % 8)]) continue;
			const [px, py] = [x * PITCH, y * PITCH];
			const path = paths.get(ink[0]);

			if (path) {
				path.d += `m${px - path.x} ${py - path.y}${cell}`;
				[path.x, path.y] = [px, py];
			} else {
				paths.set(ink[0], { d: `M${px} ${py}${cell}`, x: px, y: py });
			}
		}
	}

	return [...paths].map(([color, { d }]) => [color, d]);
}

/** 0 to 1 as `value` goes from `from` to `to`, held at the ends. */
export const ramp = (value: number, from: number, to: number) => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** Exact #rrggbb, the one form card colors take (computer.localnetwork.defs#cardColors). */
export const HEX = /^#[0-9a-f]{6}$/i;

/**
 * How far apart a card's text and its ground must be (WCAG AA for text under 24 points, the cards' smallest being 22),
 * and its backdrop and its ground (AA for what isn't text).
 */
export const TEXT_CONTRAST = 4.5;

export const ACCENT_CONTRAST = 3;

/** Every ink a card writes in straight on its ground. */
const TEXT = [text.fg, text.fgSoft, text.fgMuted, text.fgSubtle];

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

/** What a card's backdrop is drawn from (PixelField): its paint and its ground. */
export type Backdrop = { paint: Paint; ground: string };

/** `color` mixed `amount` of the way toward `ground`, both #rrggbb: a darker square of it, for depth Bayer can't give. */
export function shade(color: string, ground: string, amount: number) {
	const channel = (hex: string, at: number) => Number.parseInt(hex.slice(at, at + 2), 16);

	const mixed = [1, 3, 5].map((at) =>
		Math.round(channel(color, at) + (channel(ground, at) - channel(color, at)) * amount)
	);

	return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}
