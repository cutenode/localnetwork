<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { light } from '#lib/testing/light.ts';
	import DateBlock from '@localnetwork/ui/DateBlock.svelte';
	import Monogram from '@localnetwork/ui/Monogram.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Monogram and date', component: Monogram, tags: ['autodocs'] });

	const names = ['Neon Tide', 'Saffron Social', 'Lowkey Lagos', 'Pirate Signal', 'Velvet Static', 'Sundial Soundsystem', 'Footwork Fever', 'Moss & Marrow', 'Harbour Lights', 'Coyote Cumbia Club', 'Glasshouse', 'Halflight'];
</script>

<Story name="Monograms" asChild>
	<ul class="grid max-w-160 grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-3">
		{#each names as name (name)}<li class="flex items-center gap-3"><Monogram {name} /><span class="text-small">{name}</span></li>{/each}
	</ul>
</Story>

<Story name="Monogram sizes" asChild>
	<div class="flex items-end gap-3"><Monogram name="Neon Tide" size="sm" /><Monogram name="Neon Tide" /><Monogram name="Neon Tide" size="lg" /><Monogram name="Neon Tide" size="xl" /><Monogram name="Neon Tide" size="2xl" /></div>
</Story>

{#snippet dates()}
	<div class="flex gap-3"><DateBlock date="2026-10-16" /><DateBlock date="2026-10-17" /><DateBlock date="2026-10-18" tone="aqua" /></div>
{/snippet}

<Story name="Dates" asChild>{@render dates()}</Story>

<Story name="Dates, light" asChild beforeEach={light}>{@render dates()}</Story>
