<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { green, light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import Cover from './Cover.svelte';
	import { COVER_STYLES, defaultCover, type CoverStyle } from './render.ts';

	// Generated covers (LOC-1260): the five styles, a few seeds each, as an event's 3:2 header and a 1:1 thumbnail.
	const { Story } = defineMeta({ title: 'Primitives/Cover', component: Cover, parameters: { layout: 'padded' } });

	const NAMES: Record<CoverStyle, string> = { glow: 'Glow', dither: 'Dither', text: 'Text', waveform: 'Waveform', spectrum: 'Spectrum' };

	const SEEDS = [3, 11, 27];
</script>

{#snippet gallery()}
	<div class="flex flex-col gap-8">
		{#each COVER_STYLES as style (style)}
			<section class="flex flex-col gap-3">
				<h2 class="text-heading">{NAMES[style]}</h2>
				<div class="grid gap-4 sm:grid-cols-3">
					{#each SEEDS as seed (seed)}<Cover cover={{ style, seed }} class="rounded-sm" />{/each}
				</div>
			</section>
		{/each}
	</div>
{/snippet}

<Story name="Every style" globals={desktop} tags={['desktop-only']} asChild>{@render gallery()}</Story>

<Story name="Every style on a phone" globals={phone} asChild>{@render gallery()}</Story>

<!-- A cover is content, like a flyer: the same pixels in Light and Green as in Dark. -->
<Story name="Every style in Light" globals={desktop} tags={['desktop-only']} beforeEach={light} asChild>{@render gallery()}</Story>

<Story name="Every style in Green" globals={desktop} tags={['desktop-only']} beforeEach={green} asChild>{@render gallery()}</Story>

<Story name="Thumbnails" globals={desktop} tags={['desktop-only']} asChild>
	<div class="flex flex-wrap gap-3">
		{#each COVER_STYLES as style (style)}<div class="w-24"><Cover cover={{ style, seed: 11 }} kind="thumbnail" class="rounded-sm" /></div>{/each}
		{#each COVER_STYLES as style (style)}<div class="w-12"><Cover cover={{ style, seed: 11 }} kind="thumbnail" class="rounded-xs" /></div>{/each}
	</div>
</Story>

<!-- The colors come from two of rekordbox's track color names, here pink and aqua, then red and green. -->
<Story name="With rekordbox colors" globals={desktop} tags={['desktop-only']} asChild>
	<div class="grid gap-4 sm:grid-cols-2">
		<Cover cover={{ style: 'dither', seed: 5, colors: ['pink', 'aqua'] }} class="rounded-sm" />
		<Cover cover={{ style: 'spectrum', seed: 5, colors: ['red', 'green'] }} class="rounded-sm" />
	</div>
</Story>

<!-- What an event with no art gets: Dither, seeded from its record key. -->
<Story name="The default for an event" globals={desktop} tags={['desktop-only']} asChild>
	<div class="grid max-w-160 gap-4">
		<Cover cover={defaultCover('3lbq2w7a2xk2c')} class="rounded-sm" />
	</div>
</Story>
