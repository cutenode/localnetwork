import ChartsCard, { LOOP_FRAMES } from '#lib/og/cards/ChartsCard.svelte';
import type { ListCardProps } from '#lib/og/cards/ListCard.svelte';
import { CARD } from '#lib/og/style.ts';
import { type Clip, FPS } from './clips';
import { clipPaths } from './paths';
import { renderCard } from './render';

/**
 * The charts' loop: their podium card once round its confetti, LOOP_FRAMES frames at FPS. Confetti falls across the
 * whole card, so each frame is the whole card drawn at it, laid over the first as a mix clip's sweep is, and the frame
 * after the last is the first.
 */
export async function drawListLoop(props: ListCardProps): Promise<Clip> {
	const frames = [];

	// One at a time: drawing is CPU on the event loop, as the cards' is.
	for (let frame = 0; frame < LOOP_FRAMES; frame++) {
		frames.push(await renderCard(ChartsCard, { ...props, frame }, CARD.width));
	}

	return {
		frames: [{ png: frames[0], secs: LOOP_FRAMES / FPS }],
		sweep: { x: 0, y: 0, frames }
	};
}

/** The charts' loop's address, as their card was last drawn in this process. */
let latest: string | undefined;

/**
 * Makes the loop of the charts' card, drawn from `props`, in the background (clips.ts), unless pauseOgClips is on. Its
 * address is named by what the card shows, so it's the charts' loop from now on (storedListLoop), once it's made.
 */
export function warmListLoop({ app, flags }: Pick<App.Locals, 'app' | 'flags'>, props: ListCardProps): void {
	const path = clipPaths.list('charts', props);
	latest = path;

	if (!flags.pauseOgClips) void app.clips.warm(path, () => drawListLoop(props));
}

/** The address of the loop of the charts' card as it was last drawn, once it's made. */
export async function storedListLoop(app: {
	clips: Pick<App.Locals['app']['clips'], 'stored'>;
}): Promise<string | undefined> {
	return latest && (await app.clips.stored(latest)) ? latest : undefined;
}
