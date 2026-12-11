<script lang="ts">
	import { Settings2 } from '@lucide/svelte';
	import type { Viewer } from '#lib/types.ts';

	/**
	 * The one way from a public page to changing it, for a project or a person's profile. A project's managers go to
	 * its dashboard; a profile's owner goes to their profile editor and staff to its listing in Find DJs. Anyone else
	 * sees nothing.
	 */
	let {
		viewer,
		project,
		profile,
		size
	}: {
		viewer: Viewer | null;
		project?: { slug: string; managers: string[] };
		profile?: { did: string };
		size?: 'sm';
	} = $props();

	const href = $derived.by(() => {
		if (!viewer) return null;

		if (project) return project.managers.includes(viewer.did) ? `/dashboard/projects/${project.slug}` : null;

		if (!profile) return null;

		if (profile.did === viewer.did) return '/dashboard/profile';

		return viewer.isStaff ? `/admin/listings/${profile.did}` : null;
	});
</script>

{#if href}<a {href} class={['btn-secondary', size === 'sm' && 'btn-sm']}><Settings2 class="size-4" />Manage</a>{/if}
