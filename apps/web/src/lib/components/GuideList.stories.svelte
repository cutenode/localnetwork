<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import { findTool } from '#lib/tools/index.ts';
	import GuideList from './GuideList.page-only.svelte';

	// As the tool pages' load lists them: localtoolbox's real guides.
	const guides = (findTool('localtoolbox')?.docs ?? []).map(({ slug, title }) => ({ slug, title }));

	/** A tool's guides, beside the page on a wide screen and folded into a button above it on a phone. */
	const { Story } = defineMeta({
		title: 'Patterns/Guide list',
		component: GuideList,
		tags: ['autodocs'],
		args: { tool: 'localtoolbox', guides, current: guides[1]?.slug }
	});
</script>

<Story name="Beside the page" globals={desktop} tags={['desktop-only']} />

<!-- On the tool's own page, with no guide open. -->
<Story name="No guide open" args={{ current: undefined }} globals={desktop} tags={['desktop-only']} />

<Story name="Folded on a phone" globals={phone} />

<Story
	name="Unfolded on a phone"
	globals={phone}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);

		await userEvent.click(canvas.getByRole('button', { name: /^Guides/ }));
		await expect(canvas.getByRole('link', { name: guides[0].title })).toBeVisible();
	}}
/>
