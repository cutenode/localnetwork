<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import type { CoverSpec } from '#lib/cover/render.ts';
	import { light } from '#lib/testing/light.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Sleeve from './Sleeve.svelte';
	import TextField from './TextField.svelte';

	const { Story } = defineMeta({
		title: 'Patterns/Sleeve',
		component: Sleeve,
		parameters: { layout: 'padded' }
	});
</script>

{#snippet sleeve(cover?: CoverSpec)}
	<Sleeve {cover}>
		{#snippet headline()}Hear it first.{/snippet}
		<form class="flex flex-col gap-5 p-5 sm:p-8 lg:p-10">
			<h1 class="text-heading">Join the list</h1>
			<TextField id="email" label="Email" type="email" autocomplete="email" />
			<button class="btn-primary w-full">Send</button>
		</form>
	</Sleeve>
{/snippet}

<Story name="Default" asChild>{@render sleeve()}</Story>

<Story name="On a phone" asChild globals={phone} beforeEach={light}>{@render sleeve()}</Story>

<!-- Any generated cover fits. -->
<Story name="Another cover" asChild>{@render sleeve({ style: 'dither', seed: 3, colors: ['red', 'yellow'] })}</Story>
