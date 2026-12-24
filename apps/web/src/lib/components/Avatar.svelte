<script lang="ts">
	import Monogram from '@localnetwork/ui/Monogram.svelte';

	/**
	 * An account's or page's photo, or its monogram when there isn't one. Sizes match Monogram's. `2xl` heads a
	 * profile or party page, as tall as the name, tagline and handle beside it. `transition` is its view-transition-name,
	 * when the same photo shows on the page a link leads to (morphName). Its class, `photo-<size>`, lets layout.css turn
	 * the corners from one size's to the other's.
	 */
	let {
		src = null,
		name,
		size = 'md',
		transition
	}: { src?: string | null; name: string; size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl'; transition?: string } = $props();

	const sizes = { sm: 'size-8 rounded-sm', md: 'size-10 rounded-sm', lg: 'size-11 rounded-sm', xl: 'size-16 rounded-sm', '2xl': 'size-20 rounded-md sm:size-28' };
</script>

{#if src}
	<img {src} alt="" loading="lazy" class="{sizes[size]} shrink-0 bg-well object-cover" style:view-transition-name={transition} style:view-transition-class={transition && `photo-${size}`} />
{:else}
	<Monogram {name} {size} {transition} />
{/if}
