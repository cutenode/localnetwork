<script lang="ts">
	import type { Snippet } from 'svelte';
	import Eyebrow, { type Tone } from './Eyebrow.svelte';

	/**
	 * A section's eyebrow, title and lede. `start` stacks them on the left, `center` is for heroes
	 * and closing calls, `split` puts the lede beside the title. `display` is the hero size. `title`
	 * can be a snippet for a heading that's more than text. A page's title (`level` 1) is set at the
	 * page size, the Style lab's one size for every page title, and ends in the block cursor by
	 * default; `cursor={false}` leaves it off a title that names one thing or reports a state.
	 * `tone` colors the eyebrow, so the props only take it with one (LOC-954).
	 */
	let {
		id,
		eyebrow,
		tone,
		title,
		lede,
		level = 2,
		size = 'title',
		align = 'start',
		cursor = true,
		actions
	}: {
		id?: string;
		title: string | Snippet;
		lede?: string;
		level?: 1 | 2 | 3;
		size?: 'title' | 'display';
		align?: 'start' | 'center' | 'split';
		cursor?: boolean;
		actions?: Snippet;
	} & ({ eyebrow?: string; tone?: undefined } | { eyebrow: string; tone: Tone }) = $props();

	const display = $derived(size === 'display');
</script>

<div class={['flex gap-x-14 gap-y-4.5', align === 'split' ? 'flex-wrap items-end justify-between' : 'flex-col', align === 'center' && 'mx-auto w-full max-w-245 items-center text-center', align === 'start' && 'max-w-190']}>
	<div class={['flex flex-col gap-4.5', align === 'split' && 'min-w-0 flex-[1_1_32rem]', align === 'center' && 'items-center']}>
		{#if eyebrow}<Eyebrow {tone}>{eyebrow}</Eyebrow>{/if}
		<svelte:element this={`h${level}`} {id} class={['text-balance wrap-anywhere', display ? 'text-display' : level === 1 ? 'text-page' : 'text-title', level === 1 && !display && cursor && 'title-cursor']}>{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}</svelte:element>
	</div>
	{#if lede}
		<p class={['text-muted', display ? 'max-w-160 text-lede sm:text-intro' : 'text-lede', align === 'split' && 'min-w-0 flex-[1_1_22rem]']}>{lede}</p>
	{/if}
	<!-- On a phone the actions stack, each the full width. -->
	{#if actions}<div class={['flex flex-col gap-3 max-sm:self-stretch sm:flex-row sm:flex-wrap', align === 'center' && 'sm:justify-center']}>{@render actions()}</div>{/if}
</div>
