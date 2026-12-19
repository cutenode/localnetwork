import { create, type Font as Face } from 'fontkit';
import { FACES, fileName } from '../../src/lib/og/style.ts';
import { baseFonts } from '../../src/lib/server/og/fonts.ts';

/** The title stack's files in the order Satori looks in them: Archivo Expanded's, then Onest's, then Noto's Greek. */
const ORDER = [
	...FACES['Archivo Expanded'].map((subset) => fileName('Archivo Expanded', subset)),
	...FACES.Onest.map((subset) => fileName('Onest', subset)),
	'Noto Sans greek',
	'Noto Sans greek-ext'
];

/**
 * Each character's advance in the cards' title face at 900, in thousandths of an em, measured from the files the server
 * draws with, as runs of consecutive code points: `[first, its advance, the next one's, ...]`.
 */
export async function titleWidths(): Promise<number[][]> {
	const fonts = await baseFonts();
	const advances = new Map<number, number>();

	for (const name of ORDER) {
		const { data } = fonts.find((font) => font.name === name && font.weight === 900)!;
		// SAFETY: a .ttf or .woff file holds one font: only a .ttc or .dfont file is a collection.
		const face = create(Buffer.from(new Uint8Array(data))) as Face;

		for (const point of face.characterSet) {
			if (!advances.has(point)) {
				advances.set(point, Math.round((face.glyphForCodePoint(point).advanceWidth / face.unitsPerEm) * 1000));
			}
		}
	}

	const runs: number[][] = [];

	for (const [point, advance] of [...advances].toSorted(([a], [b]) => a - b)) {
		const run = runs.at(-1);

		if (run && run[0] + run.length - 1 === point) run.push(advance);
		else runs.push([point, advance]);
	}

	return runs;
}
