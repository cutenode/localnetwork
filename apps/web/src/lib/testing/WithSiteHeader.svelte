<script lang="ts">
	import type { Snippet } from 'svelte';
	import { siteNav } from '#lib/nav.ts';
	import SiteHeader from '#lib/ui/SiteHeader.svelte';

	/**
	 * A story's page under the site header, signed in, as the layout draws it, so a panel that sticks below the header
	 * sits where it does in the app (LOC-1406).
	 */
	let { children }: { children: Snippet } = $props();

	const nav = siteNav({ did: 'did:plc:neon', handle: 'neon.test', roles: [], isAdmin: false, isStaff: false, spacesCapable: true }, 0);
</script>

<SiteHeader {...nav} />
{@render children()}
