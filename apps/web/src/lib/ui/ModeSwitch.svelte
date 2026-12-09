<script lang="ts">
	import { COLOR_SCHEMES, SCHEME_COLORS, type ColorScheme } from '#lib/color-scheme.ts';

	/**
	 * The header's colour mode switch: every mode as a swatch in a row, the page's own ringed, so one click picks one.
	 * Each swatch is its mode's ground with its accent in the middle; "match system" is Dark and Light split on the
	 * diagonal, as two clipped halves rather than a gradient, which Chromium draws differently on arm64 and x64.
	 * Matching the system, the swatch the page is drawn in gets a ring in fg-subtle, since its fill alone vanishes into
	 * the page. `labels` names each mode and `label` the row. `onpick` gets the mode and, for a pointer pick, the point to
	 * sweep it in from, the swatch's centre. A radio group: the arrow keys move between modes and pick as they go, with
	 * no point, so a run of presses doesn't sweep the page each time.
	 */
	let {
		scheme,
		label,
		labels,
		onpick
	}: {
		scheme: ColorScheme;
		label: string;
		labels: Record<ColorScheme, string>;
		onpick: (scheme: ColorScheme, from?: { x: number; y: number }) => void;
	} = $props();

	const swatches: HTMLButtonElement[] = $state([]);

	/** Picks the mode at `index`, from the swatch's centre when `swept`. */
	function pick(index: number, swept: boolean) {
		const next = COLOR_SCHEMES[index];

		if (next === scheme) return;
		const box = swept ? swatches[index]?.getBoundingClientRect() : undefined;
		onpick(next, box && { x: box.left + box.width / 2, y: box.top + box.height / 2 });
	}

	function onkeydown(event: KeyboardEvent, index: number) {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];

		if (!step) return;
		event.preventDefault();
		const next = (index + step + COLOR_SCHEMES.length) % COLOR_SCHEMES.length;
		swatches[next]?.focus();
		pick(next, false);
	}
</script>

<div role="radiogroup" aria-label={label} class="flex w-fit items-center gap-0.5 rounded-full border border-line p-0.5">
	{#each COLOR_SCHEMES as mode, index (mode)}
		{@const on = mode === scheme}
		<button
			bind:this={swatches[index]}
			type="button"
			role="radio"
			aria-checked={on}
			aria-label={labels[mode]}
			title={labels[mode]}
			tabindex={on ? 0 : -1}
			onclick={(event) => pick(index, event.detail > 0)}
			onkeydown={(event) => onkeydown(event, index)}
			data-mode={mode}
			class="group grid size-8 cursor-pointer place-items-center rounded-full"
		>
			<span
				aria-hidden="true"
				class={[
					'relative grid size-5 place-items-center overflow-hidden rounded-full transition-transform duration-200 group-hover:scale-125 motion-reduce:transition-none motion-reduce:group-hover:scale-100',
					on ? 'ring-2 ring-fg ring-offset-2 ring-offset-bg' : 'ring-1 ring-line-strong'
				]}
			>
				{#if mode === 'auto'}
					<span class="absolute inset-0" style:background={SCHEME_COLORS.dark.ground}></span>
					<span class="absolute inset-0 [clip-path:polygon(100%_0,100%_100%,0_100%)]" style:background={SCHEME_COLORS.light.ground}></span>
				{:else}
					<span class="absolute inset-0" style:background={SCHEME_COLORS[mode].ground}></span>
					<span class="relative size-2 rounded-full" style:background={SCHEME_COLORS[mode].accent}></span>
				{/if}
			</span>
		</button>
	{/each}
</div>

<style>
	/* Matching the system, the Dark or the Light swatch is the page's own colour, so its ring is all that edges it, and
	   line-strong is too faint for that. fg-subtle reaches 3:1 on every ground (ModeSwitch.svelte.test.ts). */
	@media (prefers-color-scheme: dark) {
		:global(:root.auto) [data-mode='dark'] > span {
			--tw-ring-color: var(--color-fg-subtle);
		}
	}

	@media (prefers-color-scheme: light) {
		:global(:root.auto) [data-mode='light'] > span {
			--tw-ring-color: var(--color-fg-subtle);
		}
	}
</style>
