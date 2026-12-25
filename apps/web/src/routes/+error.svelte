<script lang="ts">
	import { page } from '$app/state';
	import Button from '@localnetwork/ui/Button.svelte';
	import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';

	const title = $derived(page.error?.title ?? (page.status === 404 ? "We couldn't find that page" : page.status === 403 ? 'Not allowed' : page.status === 503 ? 'Directory offline' : 'Something went wrong'));

	// An error with its own heading, like an account that isn't active, isn't a fault, so no status code heads it.
	const eyebrow = $derived(page.error?.title ? undefined : `Error ${page.status}`);

	// SvelteKit's own 404 message is just "Not Found", which the title already says.
	const lede = $derived(page.status === 404 && page.error?.message === 'Not Found' ? 'The link may be out of date, or the page has moved.' : page.error?.message);
</script>

<svelte:head><title>{page.error?.title ?? page.status} · Local Network</title></svelte:head>

<div class="container-page flex flex-col gap-6 py-20 text-center sm:py-30">
	<SectionHeader cursor={false} level={1} align="center" {eyebrow} {title} {lede}>
		{#snippet actions()}<Button href="/">Back to home</Button><Button variant="secondary" href="/djs">Find DJs</Button>{/snippet}
	</SectionHeader>
	<!-- Only staff are told why a page is hidden. -->
	{#if page.error?.reason}<p class="text-caption text-fg-subtle">{page.error.reason}</p>{/if}
	<!-- A reference is for reporting a fault, so a missing or refused page doesn't show one. -->
	{#if page.error?.requestId && page.status >= 500}<p class="font-mono text-caption text-fg-subtle">Reference: {page.error.requestId}</p>{/if}
</div>
