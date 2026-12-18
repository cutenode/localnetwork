<script lang="ts">
	import MixPage from '#lib/components/mix/MixPage.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<MixPage by={data.performer} mix={data.mix} report={data.report} sets={data.sets} source={data.source} meta={data.meta} />
