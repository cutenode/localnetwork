<script module lang="ts">
	import type { Viewer } from '#lib/types.ts';

	/** Where Manage goes for `viewer` on `profile`'s page: its owner to edit mode, staff to its listing, anyone else nowhere. */
	export function manageHref(viewer: Viewer | null, profile: { did: string } | undefined): string | null {
		if (!viewer || !profile) return null;

		if (profile.did === viewer.did) return '/@me?edit';

		return viewer.isStaff ? `/admin/listings/${profile.did}` : null;
	}
</script>

<script lang="ts">
	import { Settings2 } from '@lucide/svelte';

	/**
	 * The one way from a person's profile to changing it: its owner goes to it in edit mode (`/@me?edit`) and staff to its
	 * listing in Find DJs. Anyone else sees nothing. As a `menu` item it's a plain row, for a menu of the page's other actions.
	 */
	let { viewer, profile, size, menu = false }: { viewer: Viewer | null; profile?: { did: string }; size?: 'sm'; menu?: boolean } = $props();

	const href = $derived(manageHref(viewer, profile));
</script>

{#if href}<a {href} class={menu ? 'flex items-center gap-2 rounded-xs px-3 py-2 text-body text-fg no-underline hover:bg-raised' : ['btn-secondary', size === 'sm' && 'btn-sm']}><Settings2 class="size-4" />Manage</a>{/if}
