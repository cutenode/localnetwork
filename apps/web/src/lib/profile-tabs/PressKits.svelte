<script module lang="ts">
	import type { ProfileTab, ProfileTabData } from './types.ts';

	export const tab: ProfileTab = {
		id: 'press-kits',
		label: 'Press kits',
		order: 60,
		has: ({ pressKits }) => Boolean(pressKits?.length)
	};
</script>

<script lang="ts">
	import EpkCards from '#lib/components/epk/EpkCards.svelte';

	let { data }: { data: ProfileTabData } = $props();
</script>

<EpkCards cards={data.pressKits ?? []} />
