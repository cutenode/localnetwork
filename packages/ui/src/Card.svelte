<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { ClassValue } from 'svelte/elements';

	/**
	 * A bordered panel. With `href` the whole card is one link. `card` sits on the page (bg),
	 * `outline` is for cards inside a card, `well` for an inset block.
	 */
	let {
		as = 'div',
		href,
		tone = 'card',
		padding = 'md',
		radius = 'xl',
		class: extra,
		children
	}: {
		as?: 'div' | 'article' | 'li' | 'section' | 'aside';
		href?: string;
		tone?: 'card' | 'outline' | 'well';
		padding?: 'none' | 'sm' | 'md' | 'lg';
		radius?: 'lg' | 'xl' | '2xl';
		class?: ClassValue;
		children: Snippet;
	} = $props();

	const classes = $derived([
		{ card: 'border border-line bg-card', outline: 'border border-line', well: 'bg-well' }[tone],
		{ none: '', sm: 'p-4', md: 'p-5', lg: 'p-6' }[padding],
		// The Terminal details' square-ish corners (LOC-1368): 6px, and 8px on the largest panels.
		{ lg: 'rounded-sm', xl: 'rounded-sm', '2xl': 'rounded-md' }[radius],
		href && 'block text-fg no-underline transition-colors hover:border-line-strong',
		extra
	]);
</script>

{#if href}
	<a {href} class={classes}>{@render children()}</a>
{:else}
	<svelte:element this={as} class={classes}>{@render children()}</svelte:element>
{/if}
