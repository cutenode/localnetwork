<script lang="ts">
	import { page } from '$app/state';
	import EpkEditor from '#lib/components/epk/EpkEditor.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import SectionHeader from '#lib/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const values = $derived(form?.values ?? data.values);
</script>

<svelte:head><title>New press kit for {data.project.profile.name} · Local Network</title></svelte:head>

<div class="flex max-w-208 flex-col gap-8">
	<SectionHeader level={1} eyebrow={data.project.profile.name} title="New press kit" lede="Make one for each kind of booking. Save a draft for the other managers to see, or publish it now." />
	{#if form?.reauth && form.error && data.viewer}<SignInAgain did={data.viewer.did} next={page.url.pathname + page.url.search} error={form.error} />{/if}
	<EpkEditor {form} {values} photoBase={null} editHref="/dashboard/projects/{data.project.slug}/profile" draft={null} others={[]} published={false} />
</div>
