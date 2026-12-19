import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import satori from 'satori';
import { html } from 'satori-html';
import sharp from 'sharp';
import type { Component } from 'svelte';
import { render } from 'svelte/server';
import { UNDRAWABLE } from '#lib/og/drawable.ts';
import { CARD, SCALE } from '#lib/og/style.ts';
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
 * `component` laid out as an SVG at CARD's size: Svelte renders its markup and Satori lays it out, with its text as
 * paths and its pictures inline. Characters in a script the cards have no font for (see UNDRAWABLE) are left out rather
 * than drawn as empty boxes. Everything else in a card's markup (tags, styles, base64) is ASCII, so they're taken out of
 * the markup as a whole.
 */
export async function layoutCard<Props extends Record<string, unknown>>(
	component: Component<Props>,
	props: Props
): Promise<string> {
	const [base] = await prepare();
	const markup = render(component, { props }).body.replaceAll('\n', '').replace(UNDRAWABLE, '');
	const cjk = await cjkFonts(markup);

	return satori(toVNode(markup), {
		...CARD,
		fonts: cjk.length ? [...base, ...cjk] : base,
		// Satori asks for what no font has. Only an emoji is drawn, as a picture: the rest is in scripts with no font.
		loadAdditionalAsset: async (code, grapheme) => (code === 'emoji' ? emojiImage(grapheme) : [])
	});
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

/** A card's SVG drawn by resvg as a PNG `width` pixels wide, within MAX_CARD_BYTES (fitPng). */
export async function drawCard(svg: string, width = CARD.width * SCALE): Promise<Png> {
	// prepare() set up resvg's wasm before Satori could lay out an SVG. resvg's wasm build can't read system fonts and is
	// given none, so text reaches it only as Satori's paths.
	const drawn = new Resvg(svg, { fitTo: { mode: 'width', value: width } });
	const image = drawn.render();
	const png = new Uint8Array(image.asPng());
	image.free();
	drawn.free();

	return fitPng(png);
}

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
