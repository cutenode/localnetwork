import { page } from 'vitest/browser';

/** Share on Bluesky on the page under test. */
export const shareLink = () => page.getByRole('link', { name: 'Share on Bluesky' });

/** The post Share on Bluesky opens Bluesky's composer with, read back from its link. */
export function sharedPost(): string | null {
	const href = new URL(shareLink().element().getAttribute('href') ?? '');

	return href.origin + href.pathname === 'https://bsky.app/intent/compose' ? href.searchParams.get('text') : null;
}
