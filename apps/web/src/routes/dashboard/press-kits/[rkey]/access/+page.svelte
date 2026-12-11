<script lang="ts">
	import KitAccess from '#lib/components/epk/KitAccess.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<KitAccess epk={data.epk} name={data.name} editHref={data.editHref} requests={data.requests} grants={data.grants} viewerDid={data.viewer?.did} {form} />
