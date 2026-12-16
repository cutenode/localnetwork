<script lang="ts">
	import NewKitScreen from '#lib/components/epk/NewKitScreen.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<NewKitScreen name={data.name} href={data.href} mixesHref={data.mixesHref} values={data.values} viewerDid={data.viewer?.did} {form} />
