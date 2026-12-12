<script lang="ts">
	import PressKitScreen from '#lib/components/epk/PressKitScreen.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<PressKitScreen name={data.name} href={data.href} mixesHref={data.mixesHref} editor={data.editor} view={data.view} viewerDid={data.viewer?.did} {form} />
