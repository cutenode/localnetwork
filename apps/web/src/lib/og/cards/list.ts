import { PITCH } from '../pixels.ts';
import { CARD, GUTTER } from '../style.ts';

/**
 * What a list page's card shows (the charts, Find DJs, Shows, Artists): what the page is, what it lists, and its first
 * few rows. A row's `lead` is its rank or its night, as `lead` says, and `share` is its count over the top row's.
 */
export type ListCardProps = {
	title: string;
	summary: string;
	lead: 'rank' | 'night' | null;
	rows: { lead: string; name: string; note: string | null; detail: string | null; share: number | null }[];
	/** What the card says with no rows. */
	empty: string;
};

/** A list card's props at one frame of its loop. */
export type ListFrameProps = ListCardProps & { frame?: number };

/** The most rows a list card has room for. */
export const ROWS = 5;

/** How many frames a list card's loop takes to come round (list-loop.ts): 2 s at 24 fps. Frame LOOP_FRAMES draws as 0. */
export const LOOP_FRAMES = 48;

export const TAU = Math.PI * 2;

/** How far through its loop `frame` is, 0 to 1. */
export const turn = (frame: number) => (frame % LOOP_FRAMES) / LOOP_FRAMES;

/** CardFrame's padding at the top and left, in points: where its content box starts on the card. */
const [TOP, LEFT] = [64, GUTTER];

/** The width of CardFrame's content box, in points. */
export const CONTENT_WIDTH = CARD.width - 2 * GUTTER;

/** Where grid cell `x`, `y` lands in CardFrame's content box, as an absolute position. */
export const placeAt = (x: number, y: number) =>
	`position: absolute; left: ${Math.round(x * PITCH - LEFT)}px; top: ${Math.round(y * PITCH - TOP)}px;`;
