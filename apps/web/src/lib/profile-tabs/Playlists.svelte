<script module lang="ts">
	import type { ProfileTab, ProfileTabData } from './types.ts';

	export const tab: ProfileTab = {
		id: 'playlists',
		label: 'Playlists',
		order: 35,
		has: ({ dj }) => Boolean(dj?.some((account) => account.picks || account.playlists.length))
	};
</script>

<script lang="ts">
	import DjTrackLists from '#lib/components/DjTrackLists.svelte';

	let { data }: { data: ProfileTabData } = $props();
</script>

{#each data.dj ?? [] as account (account.did)}<DjTrackLists picks={account.picks} playlists={account.playlists} />{/each}
