import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { shareLink } from '#lib/testing/share.ts';
import ShareOnBluesky from './ShareOnBluesky.page-only.svelte';

const meta = { ...PAGE_META, title: 'Winter Opening', url: 'https://localnetwork.test/party/3lz/3mw/winter-opening' };

describe('ShareOnBluesky', () => {
	it("opens Bluesky's composer in a new tab with the page's title and address", async () => {
		await render(ShareOnBluesky, { meta });

		await expect
			.element(shareLink())
			.toHaveAttribute(
				'href',
				'https://bsky.app/intent/compose?text=Winter%20Opening%0Ahttps%3A%2F%2Flocalnetwork.test%2Fparty%2F3lz%2F3mw%2Fwinter-opening'
			);
		await expect.element(shareLink()).toHaveAttribute('target', '_blank');
		await expect.element(shareLink()).toHaveAttribute('rel', 'noopener noreferrer');
	});

	it('draws nothing for a page kept out of search, or without metadata', async () => {
		const hidden = await render(ShareOnBluesky, { meta: { ...meta, noindex: true } });

		expect(shareLink().elements()).toHaveLength(0);
		await hidden.unmount();
		await render(ShareOnBluesky, { meta: undefined });

		expect(shareLink().elements()).toHaveLength(0);
	});
});
