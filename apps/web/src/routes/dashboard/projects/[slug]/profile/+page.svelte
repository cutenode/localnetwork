<script lang="ts">
	import ProjectForm from '#lib/components/ProjectForm.svelte';
	import { draftKey } from '#lib/form-draft.page-only.svelte.ts';
	import SectionHeader from '#lib/ui/SectionHeader.svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
</script>

<svelte:head><title>Edit {data.project.profile.name} · Local Network</title></svelte:head>

<div class="flex max-w-4xl flex-col gap-8">
	<SectionHeader cursor={false} level={1} eyebrow="Propose changes" title={data.project.profile.name} />
	<p class="notice notice-info">Changes go to a moderator before they're published. You can keep editing the review request until it's reviewed.</p>
	<ProjectForm {form} values={form?.values ?? data.values} sets={data.sets} avatarUrl={data.project.avatarUrl} showMessage submitLabel="Send for review" geocoder={data.geocoder} draft={draftKey(data.viewer, `project:${data.project.uri}`)}>
		{#snippet footer()}<a href="/dashboard/projects/{data.project.slug}" class="btn-ghost">Cancel</a>{/snippet}
	</ProjectForm>
</div>
