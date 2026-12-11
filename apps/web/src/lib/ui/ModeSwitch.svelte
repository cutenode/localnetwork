<script lang="ts">
	import { Contrast, Leaf, Moon, Sun } from '@lucide/svelte';
	import { COLOR_SCHEMES, type ColorScheme } from '#lib/color-scheme.ts';

	/**
	 * The header's color mode switch: every mode as an icon in a pill (half a circle for "match system", a moon, a
	 * sun, a leaf for Green), so one click picks one. A blob of the accent springs across to the page's own and
	 * overshoots a little, and the icons tilt under the pointer; both hold still under reduced motion. `labels` names
	 * each mode and `label` the row. `onpick` gets the mode and, for a pointer pick, the point to sweep it in from, the
	 * button's center. A radio group: the arrow keys move between modes and pick as they go, with no point, so a run of
	 * presses doesn't sweep the page each time. Forced colors (Windows contrast themes) paint the blob over, so there the
	 * picked mode gets a Highlight outline instead.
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

	const icons = { auto: Contrast, dark: Moon, light: Sun, green: Leaf };

	const swatches: HTMLButtonElement[] = $state([]);

	const at = $derived(COLOR_SCHEMES.indexOf(scheme));

	/** Picks the mode at `index`, from the button's center when `swept`. */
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

<div role="radiogroup" aria-label={label} class="relative flex w-fit items-center rounded-full bg-fg/8 p-0.75">
	<span
		aria-hidden="true"
		class="absolute top-0.75 left-0.75 h-8 w-9 rounded-full bg-accent transition-[translate] duration-300 ease-[cubic-bezier(0.5,1.8,0.4,0.8)] motion-reduce:transition-none"
		style:translate="{at * 100}% 0"
	></span>
	{#each COLOR_SCHEMES as mode, index (mode)}
		{@const on = mode === scheme}
		{@const Icon = icons[mode]}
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
			class={['group relative grid h-8 w-9 cursor-pointer place-items-center rounded-full transition-colors', on ? 'text-acc-ink forced-colors:outline-2 forced-colors:outline-offset-[-2px] forced-colors:outline-[color:Highlight]' : 'text-muted hover:text-fg']}
		>
			<Icon aria-hidden="true" class="size-4.5 transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:-rotate-8 motion-reduce:transition-none motion-reduce:group-hover:translate-none motion-reduce:group-hover:rotate-none" strokeWidth={2.25} />
		</button>
	{/each}
</div>
