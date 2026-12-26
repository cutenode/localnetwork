<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import Tag from '@localnetwork/ui/Tag.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Tag', component: Tag, tags: ['autodocs'] });
</script>

<script lang="ts">
	let filter = $state('All');
</script>

<Story name="Genres" asChild>
	<div class="flex flex-wrap gap-1.5"><Tag>techno</Tag><Tag>dub techno</Tag><Tag>hypnotic techno</Tag></div>
</Story>

<Story name="Linked genres" asChild>
	<div class="flex flex-wrap gap-1.5"><Tag href="/djs?genres=disco">disco</Tag><Tag href="/djs?genres=house">house</Tag><Tag href="/djs?genres=edits">edits</Tag></div>
</Story>

<Story name="Filters" asChild>
	<div role="group" aria-label="Kind of night" class="flex flex-wrap gap-1.5">
		{#each ['All', 'Club', 'Radio', 'Daytime'] as option (option)}<Tag pressed={filter === option} onclick={() => (filter = option)}>{option}</Tag>{/each}
	</div>
</Story>

<Story name="Quiet" asChild>
	<div class="flex flex-wrap gap-1.5"><Tag variant="quiet">club</Tag><Tag variant="quiet">radio</Tag><Tag variant="quiet">livestream</Tag></div>
</Story>
