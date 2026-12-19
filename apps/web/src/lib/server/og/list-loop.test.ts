import { imageSize } from 'image-size';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { INK } from '#lib/cover/render.ts';
import ListCard, { type ListCardProps, LOOP_FRAMES } from '#lib/og/cards/ListCard.svelte';
import { artists, charts, djs, shows } from '#lib/og/cards/fixtures.ts';
import { numeral } from '#lib/og/numeral.ts';
import { lookOf } from '#lib/og/pixels.ts';
import { CARD, SERVED } from '#lib/og/style.ts';
import { FPS } from './clips';
import { drawListLoop } from './list-loop';
import { layoutCard, renderCard } from './render';

const PAGES = { charts, artists, djs, shows };

/**
 * The backdrop image Satori inlines in a card's SVG, and the SVG without it: the card's words, rules and footer. Satori
 * also defines an empty mask for each of the backdrop's colors, which are left out with it.
 */
function split(svg: string) {
	const backdrop = /<image[^>]*href="data:image\/svg\+xml;utf8,([^"]*data-backdrop[^"]*)"[^>]*\/>/.exec(svg)!;

	const words = svg
		.replace(backdrop[0], '')
		.replaceAll(/<mask id="[^"]*"><rect x="0" y="0" width="0"[^>]*\/><\/mask>/g, '');

	return { words, backdrop: decodeURIComponent(backdrop[1]) };
}

/** Each square of a backdrop's SVG, by its top left in points, with its color. */
function squares(backdrop: string) {
	const drawn: { x: number; y: number; color: string }[] = [];

	for (const [, d, color] of backdrop.matchAll(/<path d="([^"]*)" fill="([^"]*)"/g)) {
		let [x, y] = [0, 0];

		for (const [, move, dx, dy] of d.matchAll(/([Mm])(-?\d+) (-?\d+)/g)) {
			[x, y] = move === 'M' ? [Number(dx), Number(dy)] : [x + Number(dx), y + Number(dy)];
			drawn.push({ x, y, color });
		}
	}

	return drawn;
}

describe("a list page's card", () => {
	it.each(Object.entries(PAGES))("draws the %s page's", async (_page, props) => {
		expect(imageSize(await renderCard(ListCard, props))).toMatchObject({ type: 'png', ...SERVED });
	});

	it('draws a first row with no note or count, and nothing at the foot without more rows', async () => {
		const alone = { ...charts, rows: [{ lead: '1', name: 'Night Bus', note: null, detail: null }] };

		expect(await layoutCard(ListCard, alone)).not.toEqual(await layoutCard(ListCard, charts));
	});

	it.each<[string, ListCardProps, string, number]>([
		['charts', charts, '1', 5],
		['shows', shows, '14', 4],
		['nothing listed', { ...shows, rows: [] }, '0', 5]
	])(
		'sets the %s numeral whole, clear of the words, with the words still and only the glint moving, every frame',
		async (_case, props, digits, scale) => {
			const { colors } = lookOf(props.title);
			const face = numeral(digits, scale);

			// Each lit cell of the face, which a square kept off the words would leave out.
			const cells = Array.from({ length: face.width * face.height }).filter((_, i) =>
				face.lit(i % face.width, Math.floor(i / face.width))
			).length;

			const first = split(await layoutCard(ListCard, props));
			const still = squares(first.backdrop);
			const where = (drawn: typeof still) => drawn.map(({ x, y }) => `${x},${y}`).sort();

			expect(still.filter(({ color }) => color === colors[0])).toHaveLength(cells);

			for (let frame = 1; frame < LOOP_FRAMES; frame++) {
				const { words, backdrop } = split(await layoutCard(ListCard, { ...props, frame }));
				const drawn = squares(backdrop);

				expect(words).toBe(first.words);
				// The same squares as the first frame: the glint only colors the numeral's own.
				expect(where(drawn)).toEqual(where(still));
				expect(drawn.filter(({ color }) => color === colors[0] || color === INK)).toHaveLength(cells);
			}
		},
		60_000
	);

	it.each(Object.entries(PAGES))(
		"comes round seamlessly on the %s page's: its last frame leads to its first",
		async (_page, props) => {
			const [start, middle, round] = await Promise.all(
				[0, LOOP_FRAMES / 2, LOOP_FRAMES].map((frame) => renderCard(ListCard, { ...props, frame }, CARD.width))
			);

			expect(round).toEqual(start);
			expect(middle).not.toEqual(start);
		}
	);
});

/** `png`'s pixels, cut to `box` when given. */
const pixels = (png: Uint8Array, box?: { left: number; top: number; width: number; height: number }) =>
	(box ? sharp(png).extract(box) : sharp(png)).raw().toBuffer();

/** Whether two images' pixels are the same, compared as bytes: a deep toEqual of a whole card's takes seconds. */
const samePixels = async (a: Promise<Buffer>, b: Promise<Buffer>) => Buffer.compare(await a, await b) === 0;

it.each(Object.entries(PAGES))(
	"draws the %s page's loop as its card for 2 s, with its numeral over it each frame just as the card draws it then",
	async (_page, props) => {
		const clip = await drawListLoop(props);
		const { x, y, frames } = clip.sweep;
		const { width, height } = imageSize(frames[0]);
		const box = { left: x, top: y, width, height };
		const [{ png, secs }] = clip.frames;

		// Partway round, mid-glint: that frame laid over the loop's card is the whole card drawn at it.
		const laid = await sharp(png)
			.composite([{ input: Buffer.from(frames[18]), left: x, top: y }])
			.png()
			.toBuffer();

		expect(clip.frames).toHaveLength(1);
		expect(secs).toBe(2);
		expect(frames).toHaveLength(2 * FPS);
		expect(await samePixels(pixels(frames[0]), pixels(png, box))).toBe(true);
		expect(
			await samePixels(pixels(laid), pixels(await renderCard(ListCard, { ...props, frame: 18 }, CARD.width)))
		).toBe(true);
	}
);
