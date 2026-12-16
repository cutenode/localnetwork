<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { light } from '#lib/testing/light.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import ShareOnBluesky from './ShareOnBluesky.page-only.svelte';

	/** Share on Bluesky, on public event, party, venue, profile, set and mix pages (LOC-1294). */
	const { Story } = defineMeta({
		title: 'Patterns/Share on Bluesky',
		component: ShareOnBluesky,
		tags: ['autodocs'],
		args: { meta: { ...PAGE_META, title: 'Winter Opening', url: 'https://localnetwork.computer/party/3lzparty/3mwinter/winter-opening' } }
	});

	const opensComposer = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const link = within(canvasElement).getByRole('link', { name: 'Share on Bluesky' });
		await expect(link.getAttribute('href')).toMatch(/^https:\/\/bsky\.app\/intent\/compose\?text=Winter%20Opening%0A/);
	};
</script>

<Story name="Share on Bluesky" play={opensComposer} />

<Story name="In Light" beforeEach={light} play={opensComposer} />
