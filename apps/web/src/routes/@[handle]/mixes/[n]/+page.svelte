<script lang="ts">
	import type { Snippet } from 'svelte';
	import MixPage from '#lib/components/mix/MixPage.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

{#snippet mixPage(editing?: { title: Snippet; fields: Snippet })}
	<MixPage by={data.performer} mix={data.mix} report={data.report} sets={data.sets} source={data.source} meta={data.meta} {editing} />
{/snippet}

{#if data.Editor}
	<data.Editor edit={data} name={data.mix.title} {form} page={mixPage} />
{:else}
	{@render mixPage()}
{/if}
