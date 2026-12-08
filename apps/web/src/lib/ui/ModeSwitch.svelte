<script lang="ts">
	import { COLOR_SCHEMES, SCHEME_COLORS, type ColorScheme } from '#lib/color-scheme.ts';

	/**
	 * The header's colour mode switch: every mode as a swatch in a row, the page's own ringed, so one click picks one.
	 * Each swatch is its mode's ground with its accent in the middle; "match system" is Dark and Light split on the
	 * diagonal. `labels` names each mode and `label` the row. `onpick` gets the mode and the point to sweep it in from,
	 * the swatch's centre. A radio group: the arrow keys move between modes and pick as they go.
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
		onpick: (scheme: ColorScheme, from: { x: number; y: number }) => void;
	} = $props();

	const swatches: HTMLButtonElement[] = $state([]);

	function pick(index: number) {
		const next = COLOR_SCHEMES[index];
		const box = swatches[index]?.getBoundingClientRect();

		if (next !== scheme) onpick(next, box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: 0, y: 0 });
	}

	function onkeydown(event: KeyboardEvent, index: number) {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];

		if (!step) return;
		event.preventDefault();
		const next = (index + step + COLOR_SCHEMES.length) % COLOR_SCHEMES.length;
		swatches[next]?.focus();
		pick(next);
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
			onclick={() => pick(index)}
			onkeydown={(event) => onkeydown(event, index)}
			class="group grid size-7 cursor-pointer sm:size-8 place-items-center rounded-full"
		>
			<span
				aria-hidden="true"
				class={[
					'relative grid size-5 place-items-center overflow-hidden rounded-full transition-transform duration-200 group-hover:scale-125 motion-reduce:transition-none motion-reduce:group-hover:scale-100',
					on ? 'ring-2 ring-fg ring-offset-2 ring-offset-bg' : 'ring-1 ring-line-strong'
				]}
			>
				{#if mode === 'auto'}
					<span class="absolute inset-0" style:background="linear-gradient(135deg, {SCHEME_COLORS.dark.ground} 50%, {SCHEME_COLORS.light.ground} 50%)"></span>
				{:else}
					<span class="absolute inset-0" style:background={SCHEME_COLORS[mode].ground}></span>
					<span class="relative size-2 rounded-full" style:background={SCHEME_COLORS[mode].accent}></span>
				{/if}
			</span>
		</button>
	{/each}
</div>
