<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { light } from '#lib/testing/light.ts';
	import StatusPill from './StatusPill.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Status pill', component: StatusPill, tags: ['autodocs'], args: { status: 'pending' } });

	const tones = {
		Good: ['approved', 'active', 'confirmed', 'success', 'verified', 'listed'],
		Warning: ['pending', 'hidden', 'negotiating', 'changes_requested', 'denied', 'outdated', 'date_passed'],
		Critical: ['rejected', 'declined', 'failure', 'failed'],
		Info: ['open', 'new', 'written'],
		Neutral: ['paused', 'unlisted', 'self', 'unsupported', 'unverified']
	};
</script>

{#snippet every()}
	<dl class="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-3">
		{#each Object.entries(tones) as [tone, statuses] (tone)}
			<dt class="text-label text-muted">{tone}</dt>
			<dd class="flex flex-wrap gap-1.5">{#each statuses as status (status)}<StatusPill {status} />{/each}</dd>
		{/each}
	</dl>
{/snippet}

<Story name="Status" />

<Story name="Every status" asChild>{@render every()}</Story>

<!-- Light's status colours are darker so each pill's text reads at 4.5:1 on its own wash (LOC-671), on the page and on the well. -->
<Story name="Every status, light" asChild beforeEach={light}>
	<div class="flex flex-col gap-4">
		{@render every()}
		<div class="rounded-lg bg-well p-4">{@render every()}</div>
	</div>
</Story>
