import type { PageLoad } from './$types';

/**
 * Edit mode comes in its own chunk, only for the DJ whose mix it is (`role`), so visitors never download it. It's loaded
 * here rather than in the page, so the server draws the edit bar and the fields, and nothing shifts as it hydrates.
 */
export const load: PageLoad = async ({ data }) => ({
	...data,
	Editor: data.role ? (await import('./MixEditor.svelte')).default : null
});
