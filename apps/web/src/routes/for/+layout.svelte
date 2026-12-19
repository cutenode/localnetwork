<script lang="ts">
	import { page } from '$app/state';
	import ForCrumbs from '#lib/components/landing/ForCrumbs.svelte';
	import { sides } from '#lib/components/landing/SideMark.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	// The side whose page this is, or none on /for itself.
	const side = $derived(page.route.id === sides.djs.href ? 'djs' : page.route.id === sides.promoters.href ? 'promoters' : undefined);
</script>

<!-- Between /for and its two pages a door's label grows into the crumb, and the crumb and the switch to the other side
trade places: they share view-transition names (SideMark's `transition`), and the root layout runs the transition. -->
{#if side}<ForCrumbs {side} />{/if}
{@render children()}
