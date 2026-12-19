import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { IconifyChars, IconifyJSON } from '@iconify-json/noto';
import type { Font, FontWeight } from 'satori';
import subsetFont from 'subset-font';
import { FACES, fileName } from '#lib/og/style.ts';

/**
 * What the cards are drawn with, all read from installed packages on the server, so none of it reaches a browser and
 * drawing a card asks nothing of the network.
 */

const resolve = createRequire(import.meta.url).resolve;

const json = async <T>(path: string): Promise<T> =>
	// SAFETY: each caller names the shape of a JSON file its package ships, which a version bump would have to change.
	JSON.parse(await readFile(resolve(path), 'utf8')) as T;

/** A Fontsource unicode-range ("U+0000-00FF,U+0131") as inclusive ranges of code points. */
export const ranges = (spec: string): [from: number, to: number][] =>
	spec.split(',').map((part) => {
		const [from, to = from] = part.trim().slice('U+'.length).split('-');

		return [Number.parseInt(from, 16), Number.parseInt(to, 16)];
	});

/**
 * Each font file read once a process. Satori keeps what it parsed from a file, and the layouts it worked out with it,
 * by the buffer it was given.
 */
const files = new Map<string, Promise<Buffer>>();

function read(path: string): Promise<Buffer> {
	let file = files.get(path);

	if (!file) files.set(path, (file = readFile(resolve(path))));

	return file;
}

const fontsource = (font: string, subset: string, weight: number) =>
	`@fontsource/${font}/files/${font}-${subset}-${weight}-normal.woff`;

/** One static font file the cards load, under the name a font stack calls it. */
type FontFile = { name: string; weight: FontWeight; path: string };

/** Noto's files load at the words' weight and the titles'. */
const NOTO_WEIGHTS = [400, 900] as const;

/**
 * The static files every card is drawn with: Onest at 400 for words, 700 for a monogram's initials and 900 for a
 * title's Cyrillic, which Archivo lacks; JetBrains Mono for data and Dela Gothic One for dates, each at its one
 * weight; and Noto Sans for Greek, which none of the site's faces has. Onest's first file comes first, since Satori
 * falls back to the first font.
 */
const BASE_FILES: FontFile[] = [
	...FACES.Onest.flatMap((subset) =>
		([400, 700, 900] as const).map((weight) => ({
			name: fileName('Onest', subset),
			weight,
			path: fontsource('onest', subset, weight)
		}))
	),
	...(['JetBrains Mono', 'Dela Gothic One'] as const).flatMap((face) =>
		FACES[face].map((subset) => ({
			name: fileName(face, subset),
			weight: 400 as const,
			path: fontsource(face.toLowerCase().replaceAll(' ', '-'), subset, 400)
		}))
	),
	...['greek', 'greek-ext'].flatMap((subset) =>
		NOTO_WEIGHTS.map((weight) => ({
			name: `Noto Sans ${subset}`,
			weight,
			path: fontsource('noto-sans', subset, weight)
		}))
	)
];

const ARCHIVO_RANGES = '@fontsource-variable/archivo/unicode.json';

const archivoFile = (subset: string) => `@fontsource-variable/archivo/files/archivo-${subset}-wdth-normal.woff2`;

const font = async ({ name, weight, path }: FontFile): Promise<Font> => ({
	name,
	weight,
	style: 'normal',
	data: await read(path)
});

/**
 * Archivo's variable files pinned at the instance text-title sets (wdth 125, wght 900), keeping each file's
 * unicode-range. Satori draws a variable font at its default instance only, and no package has this one as a static
 * font. hb-subset (harfbuzz's wasm build) takes about 30 ms a file, once a process.
 */
async function archivoExpanded(): Promise<Font[]> {
	const subsets = await json<Record<string, string>>(ARCHIVO_RANGES);

	return Promise.all(
		FACES['Archivo Expanded'].map(async (subset) => {
			const text = ranges(subsets[subset])
				.flatMap(([from, to]) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)))
				.join('');

			const variable = await readFile(resolve(archivoFile(subset)));

			return {
				name: fileName('Archivo Expanded', subset),
				weight: 900,
				style: 'normal',
				data: await subsetFont(variable, text, { variationAxes: { wdth: 125, wght: 900 }, targetFormat: 'truetype' })
			} satisfies Font;
		})
	);
}

let base: Promise<Font[]> | undefined;

/** The fonts every card is drawn with: BASE_FILES, then Archivo Expanded for titles. */
export const baseFonts = () =>
	(base ??= Promise.all([...BASE_FILES.map(font), archivoExpanded()]).then((fonts) => fonts.flat()));

/**
 * Noto Sans's CJK families, in the order a character is looked for in them: Japanese for kana and the Han it has,
 * Korean for Hangul, then Simplified and Traditional Chinese for Han that Japanese lacks.
 */
const CJK = ['jp', 'kr', 'sc', 'tc'] as const;

/** The characters only a CJK family draws. */
const CJK_CHARACTER = /[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Hang}　-〿＀-￯]/gu;

/** One of a CJK family's numbered files, which Fontsource splits it into by unicode-range. */
type Chunk = { family: (typeof CJK)[number]; index: string; ranges: [from: number, to: number][] };

const cjkRanges = (family: Chunk['family']) => `@fontsource/noto-sans-${family}/unicode.json`;

/** A CJK chunk's files, at the words' weight and the titles'. */
const cjkFiles = ({ family, index }: Chunk): FontFile[] =>
	NOTO_WEIGHTS.map((weight) => ({
		name: `Noto Sans ${family} ${index}`,
		weight,
		path: fontsource(`noto-sans-${family}`, index, weight)
	}));

let chunks: Promise<Chunk[]> | undefined;

const cjkChunks = async () =>
	(
		await Promise.all(
			CJK.map(async (family) =>
				Object.entries(await json<Record<string, string>>(cjkRanges(family))).flatMap(([subset, spec]) => {
					const index = /^\[(\d+)\]$/.exec(subset)?.[1];

					return index ? [{ family, index, ranges: ranges(spec) }] : [];
				})
			)
		)
	).flat();

/**
 * The CJK files `text` needs. They're found before Satori lays a card out, rather than through its
 * loadAdditionalAsset: Satori adds those to the fonts it keeps across cards, so a card's characters would be drawn from
 * whichever family an earlier card happened to load.
 */
export async function cjkFonts(text: string): Promise<Font[]> {
	const characters = new Set(text.match(CJK_CHARACTER));

	if (!characters.size) return [];

	const all = await (chunks ??= cjkChunks());
	const needed = new Set<Chunk>();

	for (const character of characters) {
		const point = character.codePointAt(0)!;
		const chunk = all.find((file) => file.ranges.some(([from, to]) => point >= from && point <= to));

		if (chunk) needed.add(chunk);
	}

	return Promise.all([...needed].flatMap(cjkFiles).map(font));
}

const EMOJI_CHARS = '@iconify-json/noto/chars.json';

const EMOJI_ICONS = '@iconify-json/noto/icons.json';

const svg = (markup: string) => `data:image/svg+xml;base64,${Buffer.from(markup).toString('base64')}`;

/** What an emoji Noto doesn't have is drawn as: nothing, rather than an empty box. */
const NO_EMOJI = svg('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>');

let emoji: Promise<[IconifyChars, IconifyJSON]> | undefined;

/**
 * `grapheme`'s Noto emoji, an SVG Satori draws in its place, since it draws no color fonts. The set (25 MB of JSON) is
 * read on the first card with an emoji, and kept.
 */
export async function emojiImage(grapheme: string): Promise<string> {
	const [chars, { icons, width = 16, height = 16 }] = await (emoji ??= Promise.all([
		json<IconifyChars>(EMOJI_CHARS),
		json<IconifyJSON>(EMOJI_ICONS)
	]));

	const points = Array.from(grapheme, (character) => character.codePointAt(0)!.toString(16));
	// The set names most emoji without the variation selector that asks for the emoji style.
	const icon = icons[chars[points.join('-')] ?? chars[points.filter((point) => point !== 'fe0f').join('-')]];

	return icon
		? svg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${icon.body}</svg>`)
		: NO_EMOJI;
}

/**
 * Every file the cards can read, as the package paths above name them: the Docker image ships only these of the font
 * packages (scripts/og-fonts.ts), so a file read here but left out of this list would be missing in production.
 *
 * @internal
 */
export const cardFiles = async (): Promise<string[]> => [
	...BASE_FILES.map(({ path }) => path),
	ARCHIVO_RANGES,
	...FACES['Archivo Expanded'].map(archivoFile),
	...CJK.map(cjkRanges),
	...(await (chunks ??= cjkChunks())).flatMap(cjkFiles).map(({ path }) => path),
	EMOJI_CHARS,
	EMOJI_ICONS
];
