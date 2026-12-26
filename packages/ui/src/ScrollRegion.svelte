<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';

	/**
	 * A box that scrolls sideways when its content is wider, focusable only while it overflows so a keyboard can scroll
	 * it, and with `fade`, fading at the right edge until it's scrolled to the end. With a `label` it's a named region;
	 * without one (several on a page with nothing to tell them apart) it's a plain box. `overflows` binds for a hint
	 * beside it.
	 */
	let {
		label,
		fade = false,
		overflows = $bindable(false),
		class: className,
		style,
		children
	}: { label?: string; fade?: boolean; overflows?: boolean; class?: ClassValue; style?: string; children: Snippet } = $props();

	let atEnd = $state(false);

	function measure(box: HTMLElement) {
		overflows = box.scrollWidth > box.clientWidth;
		atEnd = box.scrollLeft + box.clientWidth >= box.scrollWidth - 1;
	}

	const watch = (box: HTMLElement) => {
		// Measured at once, not on the observer's first callback a frame later, so it's focusable before anything looks.
		measure(box);
		const resizes = new ResizeObserver(() => measure(box));
		resizes.observe(box);

		// The content too: it can widen inside a box that keeps its size, as when the web fonts arrive.
		if (box.firstElementChild) resizes.observe(box.firstElementChild);

		// Content drawn later (a capture waiting on its font) is measured as it's added, not a frame after.
		const changes = new MutationObserver(() => measure(box));
		changes.observe(box, { childList: true, subtree: true });

		return () => {
			resizes.disconnect();
			changes.disconnect();
		};
	};
</script>

<!-- Focusable only while it overflows, so a keyboard can scroll it; a box that fits stays out of the tab order. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div {@attach watch} onscroll={(event) => measure(event.currentTarget)} role={label ? 'region' : undefined} aria-label={label} tabindex={overflows ? 0 : undefined} class={['overflow-x-auto', fade && overflows && !atEnd && 'mask-r-from-[calc(100%-3rem)]', className]} {style}>
	{@render children()}
</div>
