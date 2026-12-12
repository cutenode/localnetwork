import { SvelteSet } from 'svelte/reactivity';

/** How long the pointer rests on a cue or pad before its capture loads, in ms. */
export const DWELL = 150;

/** What Chromium browsers say about the connection (the Network Information API, which TypeScript's DOM types leave out). */
type Connection = { saveData?: boolean; effectiveType?: string };

/** Whether the browser asks pages to save data: Save-Data is on, or the connection is 2G or slower. */
function savingData() {
	// SAFETY: where navigator.connection exists it's a NetworkInformation, which has both fields; elsewhere it's undefined.
	const connection = (navigator as Navigator & { connection?: Connection }).connection;

	return connection?.saveData === true || (connection?.effectiveType ?? '').endsWith('2g');
}

/**
 * Which of a row of captures may load, and which one is showing. A capture loads once it's selected
 * or `load`ed (pointed at), after `dwell` ms when there is one, so passing over others on the way to
 * a capture loads nothing. With `count`, the row's length, the captures either side of the selected
 * one (wrapping, as the arrow keys do) load once it settles, so the next pick is often there already.
 * Neither a pointed-at capture nor a neighbor loads when the browser asks to save data. The one
 * showing stays up until the selected one settles (loads, or fails and leaves its alt text), so
 * switching never shows an empty frame. Call it while a component initialises: it keeps `selected`
 * in step with an effect.
 */
export function captureStage(
	selected: () => number,
	{ dwell = 0, count }: { dwell?: number; count?: () => number } = {}
) {
	const picked = new SvelteSet([0]);

	const settled = new SvelteSet<number>();

	let showing = $state(0);

	let timer: ReturnType<typeof setTimeout> | undefined;

	function load(i: number) {
		clearTimeout(timer);

		if (picked.has(i) || (i !== selected() && savingData())) return;

		if (dwell) timer = setTimeout(() => picked.add(i), dwell);
		else picked.add(i);
	}

	/** Shows the selected capture, once it has settled, and starts loading its neighbors. */
	function show(i: number) {
		showing = i;

		const length = count?.();

		if (!length || savingData()) return;

		for (const step of [-1, 1]) picked.add((i + step + length) % length);
	}

	$effect(() => {
		load(selected());

		if (settled.has(selected())) show(selected());

		return () => clearTimeout(timer);
	});

	return {
		/** The captures that may load. */
		picked,
		get showing() {
			return showing;
		},
		/** Whether the selected capture is still on its way. */
		get busy() {
			return showing !== selected();
		},
		load,
		/** For a capture's `onsettle`. */
		settle(i: number) {
			settled.add(i);

			if (i === selected()) show(i);
		}
	};
}
