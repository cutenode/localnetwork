<script lang="ts">
	import Monogram from '#lib/ui/Monogram.svelte';

	/**
	 * A project's or account's photo, or its monogram when there isn't one. Sizes match Monogram's. `2xl` heads a
	 * profile, party or venue page, as tall as the name, tagline and handle beside it.
	 */
	let { src = null, name, size = 'md' }: { src?: string | null; name: string; size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' } = $props();

	const sizes = { sm: 'size-8 rounded-sm', md: 'size-10 rounded-sm', lg: 'size-11 rounded-sm', xl: 'size-16 rounded-sm', '2xl': 'size-20 rounded-md sm:size-28' };
</script>

{#if src}
	<img {src} alt="" loading="lazy" class="{sizes[size]} shrink-0 bg-well object-cover" />
{:else}
	<Monogram {name} {size} />
{/if}
