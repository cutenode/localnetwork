import { UNDRAWABLE } from './drawable.ts';
import { TITLE_TRACKING } from './style.ts';
import runs from './title-widths.json' with { type: 'json' };

/**
 * Each character's advance in the title face, in thousandths of an em, by code point: Archivo Expanded's, then the
 * fallbacks' the server draws with for what it lacks. scripts/og-title-widths.ts measures them from the font files.
 */
const advances = new Map(runs.flatMap(([first, ...widths]) => widths.map((width, i) => [first + i, width] as const)));

/** A grapheme the table doesn't have (a CJK character, an emoji) is taken as square, which those are. */
const SQUARE = 1000;

const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * The share of a line a title is fitted to. Satori sets a line up to 1% wider than these widths add up to ('Find your
 * DJ.' at 134px: 1,061px against 1,054px), and a browser differs again, so a title that only just fits by them could
 * still wrap.
 */
const SLACK = 0.98;

/** Scripts written without spaces, which break between any two characters. */
const UNSPACED = /([\p{scx=Han}\p{scx=Hira}\p{scx=Kana}])/u;

/**
 * `text`'s width in the title face, in em, with its tracking. Never narrower than a browser draws it: kerning, which
 * the table leaves out, only narrows the face's pairs. A profile's header sizes its name with it before it's measured.
 */
export function emWidth(text: string): number {
	let thousandths = 0;

	for (const { segment } of graphemes.segment(text)) {
		thousandths += (advances.get(segment.codePointAt(0)!) ?? SQUARE) + TITLE_TRACKING * 1000;
	}

	return thousandths / 1000;
}

/**
 * The pieces a line may break between, each with whether a space comes before it: the words, and the characters of a
 * script written without spaces.
 */
function pieces(text: string): { em: number; spaced: boolean }[] {
	return text
		.split(/\s+/)
		.filter(Boolean)
		.flatMap((word) =>
			word
				.split(UNSPACED)
				.filter(Boolean)
				.map((piece, index) => ({ em: emWidth(piece), spaced: index === 0 }))
		);
}

/** How many lines `text` takes, wrapped at `width` em, or Infinity when a word doesn't fit on a line of its own. */
function lineCount(text: string, width: number): number {
	const space = emWidth(' ');
	let lines = 0;
	let line = 0;

	for (const { em, spaced } of pieces(text)) {
		if (em > width) return Infinity;
		const after = line + (spaced ? space : 0) + em;

		if (lines && after <= width) {
			line = after;
		} else {
			lines += 1;
			line = em;
		}
	}

	return lines;
}

/**
 * The size to set a title at: the largest from `max` down to `min`, in steps of 2px, at which `text` takes at most
 * `lines` lines of `width` px without a word broken, measured from the title face's widths. `min` when none fits, where
 * clamp cuts it with an ellipsis. What the server leaves out of a card (UNDRAWABLE) isn't measured, so a title is sized
 * by what gets drawn.
 */
export function titleSize(
	text: string,
	{ width, lines, max, min }: { width: number; lines: number; max: number; min: number }
): number {
	const drawn = text.replace(UNDRAWABLE, '');

	for (let size = max; size > min; size -= 2) {
		if (lineCount(drawn, (width * SLACK) / size) <= lines) return size;
	}

	return min;
}
