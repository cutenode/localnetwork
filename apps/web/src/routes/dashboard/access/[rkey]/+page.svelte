<script lang="ts">
	import EpkAsk from '#lib/components/epk/EpkAsk.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<EpkAsk epk={data.epk} performer={data.performer} access={data.access} kitHref={data.kitHref} error={form && 'error' in form ? form.error : undefined} />
