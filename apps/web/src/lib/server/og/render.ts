import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import satori, { type SatoriNode } from 'satori';
import { html } from 'satori-html';
import sharp from 'sharp';
import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { UNDRAWABLE } from '#lib/og/drawable.ts';
import { CARD, SCALE } from '#lib/og/style.ts';
import { type Box, CLEAR, LIFT, type Lifted, type MovingBackdrop } from '#lib/og/pixels.ts';
import { baseFonts, cjkFonts, emojiImage } from './fonts';

/** The most a card may weigh: WhatsApp shows no picture over 600 KB. */
export const MAX_CARD_BYTES = 600_000;

/** A card's bytes, on an ArrayBuffer of their own so a Response takes them. */
export type Png = Uint8Array<ArrayBuffer>;

/**
 * Palettes a card still over MAX_CARD_BYTES at CARD's size is re-encoded with. A PNG stores 17 to 256 colors at 8 bits a
 * pixel, so fewer than 256 saves little until 16, at 4 bits: random noise came to 759 KB at 256 or 64 colors and 379 KB
 * at 16.
 */
const PALETTES = [256, 16];

/**
 * How hard sharp works on a palette, 1 to 10. Past 4 a 1200×630 card took four times as long (1.4 s for random noise at
 * 7) for no smaller file.
 */
const PALETTE_EFFORT = 4;

const resolve = createRequire(import.meta.url).resolve;

declare global {
	/**
	 * resvg's wasm, set up. It can be set up once a process, and the dev server evaluates this module again after an
	 * edit, so the setup is kept where the next copy finds it.
	 */
	var resvgReady: Promise<void> | undefined;
}

/**
 * The fonts and resvg's wasm, read from the installed packages on the first render. Drawing a card asks nothing of the
 * network: outbound requests go through the app's guarded fetch, and a card has nothing to fetch.
 */
const prepare = () =>
	Promise.all([
		baseFonts(),
		(globalThis.resvgReady ??= readFile(resolve('@resvg/resvg-wasm/index_bg.wasm')).then(initWasm))
	]);

/**
 * `markup` as Satori's element tree. It goes to satori-html as a template's one string: given a plain string,
 * ultrahtml's `html` tag loops over it a character at a time, quadratic in its length, which took 1.7 s for a card
 * with a press photo in it. An empty element needs `display: flex`: satori-html gives it `children: []`, which Satori
 * reads as several children and refuses anywhere else.
 */
function toVNode(markup: string) {
	// Satori takes React's element type, which has a key.
	return { ...html(Object.assign([markup], { raw: [markup] })), key: null };
}

/**
 * What a card leaves out of its markup, with the spaces before it: what it has no font for (UNDRAWABLE) and flags,
 * which Noto's emoji set has no picture of. The words left then measure as they would without it, and a backdrop keeps
 * the same squares clear of them.
 */
const LEFT_OUT = new RegExp(String.raw`\s*(?:${UNDRAWABLE.source}|\p{Regional_Indicator})+`, 'gu');

/**
 * Whether a laid-out node is something a backdrop keeps clear of: words, a drawing (a waveform), or a chip, bar
 * or rule (a background or border) smaller than the card, which leaves out the card's own ground and backdrop.
 */
function keepsClear({ type, textContent, props, width }: SatoriNode) {
	const style: { backgroundColor?: string; border?: string; borderTop?: string } | undefined = props.style;

	return (
		width < CARD.width &&
		Boolean(type === 'svg' || textContent || style?.backgroundColor || style?.border || style?.borderTop)
	);
}

/**
 * `component` laid out as an SVG at CARD's size: Svelte renders its markup and Satori lays it out, with its text as
 * paths and its pictures inline. Characters in a script the cards have no font for (see UNDRAWABLE) are left out rather
 * than drawn as empty boxes. Everything else in a card's markup (tags, styles, base64) is ASCII, so they're taken out of
 * the markup as a whole. A card with a generated backdrop (PixelField) is laid out twice: once to find where its words
 * and chips land, then with the backdrop's squares kept off them (CLEAR).
 */
export async function layoutCard<Props extends Record<string, unknown>>(
	component: Component<Props>,
	props: Props
): Promise<string> {
	const clear: Box[] = [];
	const { markup, markupOf, layout } = await layouts(component, props, new Map([[CLEAR, clear]]));

	if (!markup.includes('data-backdrop')) return layout(markup);
	await layout(markup, (node) => keepsClear(node) && clear.push(node));

	return layout(markupOf());
}

/**
 * `component` laid out once as a clip draws it (loops.ts): `words`, the SVG of its words, chips and drawings on a clear
 * ground, the boxes its backdrop keeps clear of, and the backdrop itself, which PixelField or a press kit hands over
 * (LIFT) for the clip to draw a frame at a time. A card without one, or with one that doesn't move, has no clip.
 */
export async function layoutLayers<Props extends Record<string, unknown>>(
	component: Component<Props>,
	props: Props
): Promise<{ words: string; clear: Box[]; field: MovingBackdrop }> {
	const clear: Box[] = [];
	const fields: Lifted[] = [];
	const lift = (field: Lifted) => fields.push(field);
	const { markup, layout } = await layouts(component, props, new Map([[LIFT, lift]]));
	const words = await layout(markup, (node) => keepsClear(node) && clear.push(node));
	const [field] = fields;

	if (field && 'svg' in field) return { words, clear, field };

	if (!field?.loop) throw new Error('a card without a moving backdrop has no clip');

	return { words, clear, field: { ...field, loop: field.loop } };
}

/** `component`'s markup rendered with `context` (markupOf), and Satori laying it out at CARD's size with its fonts. */
async function layouts<Props extends Record<string, unknown>>(
	component: Component<Props>,
	props: Props,
	context: Map<string, unknown>
) {
	const [base] = await prepare();
	const markupOf = () => render(component, { props, context }).body.replaceAll('\n', '').replace(LEFT_OUT, '');
	const markup = markupOf();
	const cjk = await cjkFonts(markup);

	const layout = (source: string, onNodeDetected?: (node: SatoriNode) => void) =>
		satori(toVNode(source), {
			...CARD,
			fonts: cjk.length ? [...base, ...cjk] : base,
			// Satori asks for what no font has. Only an emoji is drawn, as a picture: the rest is in scripts with no font.
			loadAdditionalAsset: async (code, grapheme) => (code === 'emoji' ? emojiImage(grapheme) : []),
			onNodeDetected
		});

	return { markup, markupOf, layout };
}

/**
 * `component` drawn as a PNG `width` pixels wide, SCALE times CARD's unless a clip's frame asks for its own: laid out
 * (layoutCard), then drawn (drawCard).
 */
export const renderCard = async <Props extends Record<string, unknown>>(
	component: Component<Props>,
	props: Props,
	width?: number
) => drawCard(await layoutCard(component, props), width);

/**
 * A backdrop as Satori writes PixelField's `<svg>`: a picture of that SVG, placed, then clipped and masked. Satori
 * writes its attributes in this order, and encodes the SVG with encodeURIComponent.
 */
const BACKDROP_PICTURE =
	/<image x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)" href="data:image\/svg\+xml;utf8,(%3Csvg data-backdrop[^"]*)" preserveAspectRatio="([^"]*)"([^>]*)\/>/g;

/**
 * A box Satori clips or masks an element to, as it writes one for an element's overflow: a clip path of one rectangle,
 * or a mask of one white rectangle.
 */
const BOX =
	/<(?:clipPath|mask) id="([^"]+)"><rect x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"(?: fill="#fff")?\/><\/(?:clipPath|mask)>/g;

/** An SVG picture as Satori places one, at its box, and whether it is a backdrop. */
const SVG_PICTURE =
	/<image x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)" href="data:image\/svg\+xml;(utf8,%3Csvg data-backdrop)?[^>]*\/>/g;

/**
 * `svg` with an SVG picture's clip and mask left off where their box holds all the picture can show, and each backdrop's
 * SVG set inline in its place rather than drawn as a picture. A backdrop shows only its box once it's inline, and a
 * picture the size of the card no more than the card; another can draw past its box (a waveform's strokes do). resvg
 * draws an SVG picture, a clip and a mask each through a layer the size of the card: at 2400 px a list card took 205 ms
 * to draw with them and 36 ms without, the site's 205 ms and 112 ms, and a press kit's 441 ms and 193 ms. Every card
 * the og tests draw comes out the same to the pixel (LOC-1633). A photo keeps its clip and mask, as resvg rounds a
 * photo's pixels differently without them.
 */
const forResvg = (svg: string) => {
	const boxes = new Map(Array.from(svg.matchAll(BOX), ([, id, ...box]) => [id, box.map(Number)] as const));

	return svg
		.replace(SVG_PICTURE, (picture, ...[x, y, width, height, backdrop]: (string | undefined)[]) => {
			const box = [Number(x), Number(y), Number(x) + Number(width), Number(y) + Number(height)];

			const fillsCard =
				!picture.includes(' transform=') && box[0] <= 0 && box[1] <= 0 && box[2] >= CARD.width && box[3] >= CARD.height;

			if (!backdrop && !fillsCard) return picture;

			// What the picture can show: its box, or no more than the card.
			const [left, top, right, bottom] = backdrop ? box : [0, 0, CARD.width, CARD.height];

			return picture.replaceAll(/ (?:clip-path|mask)="url\(#([^)]*)\)"/g, (use, id: string) => {
				const [x0, y0, across, down] = boxes.get(id) ?? [];
				const holdsAll = x0 <= left && y0 <= top && x0 + across >= right && y0 + down >= bottom;

				return holdsAll ? '' : use;
			});
		})
		.replace(BACKDROP_PICTURE, (...[, x, y, width, height, picture, fit, rest]: string[]) => {
			// Up to the tag's end, before the slash of an empty one (`<svg .../>`, an empty list's backdrop).
			const backdrop = decodeURIComponent(picture).replace(
				/^<svg[^>]*?(?=\/?>)/,
				(tag) =>
					`${tag.replaceAll(/ (?:width|height)="[^"]*"/g, '')} x="${x}" y="${y}" width="${width}" height="${height}" preserveAspectRatio="${fit}"`
			);

			return `<g${rest}>${backdrop}</g>`;
		});
};

/** A card's SVG drawn by resvg `width` pixels wide, read out by `read` before resvg lets the picture go. */
function drawWith<T>(svg: string, width: number, read: (image: ReturnType<InstanceType<typeof Resvg>['render']>) => T) {
	// prepare() set up resvg's wasm before Satori could lay out an SVG. resvg's wasm build can't read system fonts and is
	// given none, so text reaches it only as Satori's paths.
	const drawn = new Resvg(forResvg(svg), { fitTo: { mode: 'width', value: width } });
	const image = drawn.render();
	const value = read(image);
	image.free();
	drawn.free();

	return value;
}

/** A card's SVG drawn by resvg as a PNG `width` pixels wide, within MAX_CARD_BYTES (fitPng). */
export async function drawCard(svg: string, width = CARD.width * SCALE): Promise<Png> {
	return fitPng(drawWith(svg, width, (image) => new Uint8Array(image.asPng())));
}

/**
 * A card's SVG drawn by resvg as RGBA pixels `width` wide, premultiplied by their alpha, for laying over another
 * picture with no PNG between: a press kit's loop spent about a third of its time making PNGs of its halftone only to
 * read them back (LOC-1633).
 */
export const drawPixels = (svg: string, width: number) => drawWith(svg, width, (image) => image.pixels);

/**
 * `png` within `max` bytes. One drawn at SCALE that's over goes down to CARD's size first (a photo behind a card can take
 * it over), which keeps every color, and then fewer and fewer colors. Past the smallest palette it's an error, so no
 * app is sent a picture it won't show.
 */
export async function fitPng(png: Png, max = MAX_CARD_BYTES): Promise<Png> {
	if (png.byteLength <= max) return png;
	const { width } = await sharp(png).metadata();

	const smaller = new Uint8Array(
		await sharp(png)
			.resize(Math.round(width / SCALE))
			.png()
			.toBuffer()
	);

	if (smaller.byteLength <= max) return smaller;

	for (const colors of PALETTES) {
		const fewer = new Uint8Array(
			await sharp(smaller).png({ palette: true, colors, effort: PALETTE_EFFORT }).toBuffer()
		);

		if (fewer.byteLength <= max) return fewer;
	}

	throw new Error(`a card is over ${max} bytes even with ${PALETTES.at(-1)} colors`);
}
