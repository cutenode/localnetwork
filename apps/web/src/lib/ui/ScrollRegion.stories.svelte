<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, waitFor, within } from 'storybook/test';
	import ScrollRegion from '@localnetwork/ui/ScrollRegion.svelte';

	const { Story } = defineMeta({
		title: 'Primitives/Scroll region',
		component: ScrollRegion,
		tags: ['autodocs']
	});

	const region = (canvasElement: HTMLElement) => within(canvasElement).getByRole('region', { name: 'Cookies' });
</script>

<!-- A table wider than its box: the region takes keyboard focus, so arrow keys can scroll it. -->
<Story
	name="Wider than its box"
	asChild
	play={async ({ canvasElement }) => {
		await waitFor(() => expect(region(canvasElement)).toHaveAttribute('tabindex', '0'));
	}}
>
	<div class="w-64">
		<ScrollRegion label="Cookies" fade>
			<table class="table-base min-w-120"><tbody><tr><td>ln_session</td><td>Keeps you signed in, with the browser you signed in from.</td><td>30 days</td></tr></tbody></table>
		</ScrollRegion>
	</div>
</Story>

<!-- The same table where it fits: nothing to scroll, so the region stays out of the tab order. -->
<Story
	name="Fits"
	asChild
	play={async ({ canvasElement }) => {
		await expect(region(canvasElement)).not.toHaveAttribute('tabindex');
	}}
>
	<div class="max-w-160">
		<ScrollRegion label="Cookies">
			<table class="table-base"><tbody><tr><td>ln_session</td><td>Keeps you signed in.</td><td>30 days</td></tr></tbody></table>
		</ScrollRegion>
	</div>
</Story>
