import ListCard, { headliner, type ListCardProps, LOOP_FRAMES, placeNumeral } from '#lib/og/cards/ListCard.svelte';
import { lookOf, pixelPaths } from '#lib/og/pixels.ts';
import { CARD } from '#lib/og/style.ts';
import { type Clip, FPS } from './clips';
import type { ListPage } from './list-cards';
import { clipPaths } from './paths';
import { drawCard, renderCard } from './render';

/**
 * A list page's loop: its card once round its numeral's glint, LOOP_FRAMES frames at FPS. The card is drawn once, and
 * the numeral's face, which nothing else overlaps, is drawn over it each frame, as a mix clip's sweep is: only the
 * glint differs from one to the next, and the frame after the last is the first.
 */
export async function drawListLoop(props: ListCardProps): Promise<Clip> {
	const placed = placeNumeral(props.rows[0]);
	const { left, top, width, height } = placed.box;
	const { ground } = lookOf(props.title);
	// First, as laying the card out sets up what drawCard draws with.
	const card = await renderCard(ListCard, props, CARD.width);
	const frames = [];

	// One at a time: drawing is CPU on the event loop, as the cards' is.
	for (let frame = 0; frame < LOOP_FRAMES; frame++) {
		const squares = pixelPaths(headliner(props.title, placed, frame)).map(
			([fill, d]) => `<path d="${d}" fill="${fill}"/>`
		);

		const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}" shape-rendering="crispEdges"><rect x="${left}" y="${top}" width="${width}" height="${height}" fill="${ground}"/>${squares.join('')}</svg>`;

		frames.push(await drawCard(svg, width));
	}

	return {
		frames: [{ png: card, secs: LOOP_FRAMES / FPS }],
		sweep: { x: left, y: top, frames }
	};
}

/** Each list page's loop's address, as its card was last drawn in this process. */
const latest = new Map<ListPage, string>();

/**
 * Makes the loop of `page`'s card, drawn from `props`, in the background (clips.ts), unless pauseOgClips is on. Its
 * address is named by what the card shows, so it's the page's loop from now on (storedListLoop), once it's made.
 */
export function warmListLoop(
	{ app, flags }: Pick<App.Locals, 'app' | 'flags'>,
	page: ListPage,
	props: ListCardProps
): void {
	const path = clipPaths.list(page, props);
	latest.set(page, path);

	if (!flags.pauseOgClips) void app.clips.warm(path, () => drawListLoop(props));
}

/** The address of the loop of `page`'s card as it was last drawn, once it's made. */
export async function storedListLoop(
	app: { clips: Pick<App.Locals['app']['clips'], 'stored'> },
	page: ListPage
): Promise<string | undefined> {
	const path = latest.get(page);

	return path && (await app.clips.stored(path)) ? path : undefined;
}
