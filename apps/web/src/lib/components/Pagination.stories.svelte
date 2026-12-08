<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { link } from '@storybook/sveltekit/navigation.mock';
	import { expect, userEvent, within } from 'storybook/test';
	import { phone } from '#lib/testing/viewports.ts';
	import Pagination from './Pagination.svelte';
	import { page } from '$app/state';

	/** The projects directory, filtered, so the links keep the search and only change the page. */
	const { Story } = defineMeta({
		title: 'Patterns/Pagination',
		component: Pagination,
		tags: ['autodocs'],
		parameters: { docs: { story: { inline: false } } },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/djs?genre=techno&page=2');
		}
	});

	const links = (canvasElement: HTMLElement) => {
		const canvas = within(canvasElement);

		return [canvas.queryByRole('link', { name: 'Previous' }), canvas.queryByRole('link', { name: 'Next' })].map((anchor) => anchor?.getAttribute('href') ?? null);
	};
</script>

<Story
	name="First page"
	args={{ page: 1, pageSize: 20, total: 45 }}
	play={async ({ canvasElement }) => {
		await expect(links(canvasElement)).toEqual([null, '/djs?genre=techno&page=2']);
	}}
/>

<Story
	name="Middle page"
	args={{ page: 2, pageSize: 20, total: 45 }}
	play={async ({ canvasElement }) => {
		await expect(links(canvasElement)).toEqual(['/djs?genre=techno&page=1', '/djs?genre=techno&page=3']);

		const next = within(canvasElement).getByRole('link', { name: 'Next' });

		await userEvent.click(next);
		// The click focused it, and the screenshot is of the page at rest.
		next.blur();
		await expect(link).toHaveBeenCalledWith('/djs?genre=techno&page=3', expect.any(MouseEvent));
	}}
/>

<Story
	name="Last page"
	args={{ page: 3, pageSize: 20, total: 45 }}
	play={async ({ canvasElement }) => {
		await expect(links(canvasElement)).toEqual(['/djs?genre=techno&page=2', null]);
	}}
/>

<!-- Everything fits on one page, so there's nothing to page through. It draws nothing, so a frame shows that
     empty result and gives its screenshot something to hold. -->
<Story
	name="One page"
	args={{ page: 1, pageSize: 20, total: 12 }}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).queryByRole('navigation', { name: 'Pagination' })).toBeNull();
	}}
>
	{#snippet template(args)}<div class="min-h-16 border border-dashed border-line"><Pagination {...args} /></div>{/snippet}
</Story>

<Story name="Phone, middle page" args={{ page: 2, pageSize: 20, total: 45 }} globals={phone} />
