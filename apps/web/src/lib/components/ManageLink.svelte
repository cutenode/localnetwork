<script lang="ts">
	import { Settings2 } from '@lucide/svelte';
	import type { Viewer } from '#lib/types.ts';

	/**
	 * The one way from a person's profile to changing it: its owner goes to their profile editor and staff to its
	 * listing in Find DJs. Anyone else sees nothing.
	 */
	let { viewer, profile, size }: { viewer: Viewer | null; profile?: { did: string }; size?: 'sm' } = $props();

	const href = $derived.by(() => {
		if (!viewer || !profile) return null;

		if (profile.did === viewer.did) return '/dashboard/profile';

		return viewer.isStaff ? `/admin/listings/${profile.did}` : null;
	});
</script>

{#if href}<a {href} class={['btn-secondary', size === 'sm' && 'btn-sm']}><Settings2 class="size-4" />Manage</a>{/if}
