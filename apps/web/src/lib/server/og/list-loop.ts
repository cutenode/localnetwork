import { type ListCardProps, LOOP_FRAMES } from '#lib/og/cards/list.ts';
import { CARD } from '#lib/og/style.ts';
import { type Clip, FPS } from './clips';
import { LIST_CARDS, type ListPage } from './list-cards';
import { clipPaths } from './paths';
import { renderCard } from './render';

/**
 * `page`'s loop: its card once round, LOOP_FRAMES frames at FPS. Each card's motion crosses most of it, so each frame is
 * the whole card drawn at it, laid over the first as a mix clip's sweep is, and the frame after the last is the first.
 */
export async function drawListLoop(page: ListPage, props: ListCardProps): Promise<Clip> {
	const frames = [];

	// One at a time: drawing is CPU on the event loop, as the cards' is.
	for (let frame = 0; frame < LOOP_FRAMES; frame++) {
		frames.push(await renderCard(LIST_CARDS[page].card, { ...props, frame }, CARD.width));
	}

	// Nothing shows through a whole card, so its backdrop is only the first frame, there because every clip has one.
	return {
		frames: [{ png: frames[0], secs: LOOP_FRAMES / FPS }],
		backdrop: [frames[0]],
		sweep: { x: 0, y: 0, frames }
	};
}

/** Each list page's loop's address, as its card was last drawn in this process. */
const latest = new Map<ListPage, string>();

/**
 * Makes the loop of `page`'s card, drawn from `props`, in the background (clips.ts), unless pauseOgClips is on. Its
 * address is named by what the card shows, so a page whose rows change gets a new loop, and the old one is never named
 * again (storedListLoop).
 */
export function warmListLoop(
	{ app, flags }: Pick<App.Locals, 'app' | 'flags'>,
	page: ListPage,
	props: ListCardProps
): void {
	const path = clipPaths.list(page, props);
	latest.set(page, path);

	if (!flags.pauseOgClips) void app.clips.warm(path, () => drawListLoop(page, props));
}

/** The address of the loop of `page`'s card as it was last drawn, once it's made. */
export async function storedListLoop(
	app: { clips: Pick<App.Locals['app']['clips'], 'stored'> },
	page: ListPage
): Promise<string | undefined> {
	const path = latest.get(page);

	return path && (await app.clips.stored(path)) ? path : undefined;
}
