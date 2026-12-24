<script lang="ts">
	import HeroHeadline from '#lib/components/HeroHeadline.svelte';
	import Sleeve from '#lib/ui/Sleeve.svelte';
	import type { LayoutProps } from './$types';

	/** Sign-in and sign-up in a sleeve, with the homepage's headline on its cover, on the grid the site's heroes sit on. */
	let { children }: LayoutProps = $props();
</script>

<section class="grid border-b border-line bg-bg bg-grid lg:min-h-[calc(100svh-4rem)]">
	<div class="container-page flex flex-col justify-center py-4 sm:py-14">
		<Sleeve>
			{#snippet headline(typing)}<HeroHeadline stack paused={typing} />{/snippet}
			{@render children()}
		</Sleeve>
	</div>
</section>
