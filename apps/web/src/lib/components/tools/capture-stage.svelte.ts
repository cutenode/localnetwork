import { SvelteSet } from 'svelte/reactivity';

/**
 * Which of a row of captures may load, and which one is showing. A capture loads once it's selected
 * or `load`ed (pointed at), after `dwell` ms when there is one, so passing over others on the way to
 * a capture loads nothing. The one showing stays up until the selected one settles (loads, or fails
 * and leaves its alt text), so switching never shows an empty frame. Call it while a component
 * initialises: it keeps `selected` in step with an effect.
 */
export function captureStage(selected: () => number, { dwell = 0 } = {}) {
	const picked = new SvelteSet([0]);

	const settled = new SvelteSet<number>();

	let showing = $state(0);

	let timer: ReturnType<typeof setTimeout> | undefined;

	function load(i: number) {
		clearTimeout(timer);

		if (picked.has(i)) return;

		if (dwell) timer = setTimeout(() => picked.add(i), dwell);
		else picked.add(i);
	}

	$effect(() => {
		load(selected());

		if (settled.has(selected())) showing = selected();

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

			if (i === selected()) showing = i;
		}
	};
}
