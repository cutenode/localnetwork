<script lang="ts">
	import { siBluesky } from 'simple-icons';
	import type { ClassValue } from 'svelte/elements';
	import { composeIntentUrl, isShareable, shareText } from '#lib/bluesky-share.page-only.ts';
	import type { PageMeta } from '#lib/meta.ts';
	import Button from '@localnetwork/ui/Button.svelte';

	/**
	 * A plain link to Bluesky's composer with the page's title and address (LOC-1294), so it works without scripts and asks
	 * for no sign-in. Nothing on a page kept out of search, whose link may carry a token (isShareable). `short` labels it
	 * Share, where Bluesky's name doesn't fit; it's still Share on Bluesky to a screen reader.
	 */
	let { meta, short = false, class: extra }: { meta: PageMeta | undefined; short?: boolean; class?: ClassValue } = $props();
</script>

{#if isShareable(meta)}<Button variant="secondary" href={composeIntentUrl(shareText(meta))} rel="noopener noreferrer" target="_blank" aria-label={short ? 'Share on Bluesky' : undefined} class={extra}><svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" class="size-4"><path d={siBluesky.path} /></svg>{short ? 'Share' : 'Share on Bluesky'}</Button>{/if}
