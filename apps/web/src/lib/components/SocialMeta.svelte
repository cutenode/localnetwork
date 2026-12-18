<script lang="ts">
	import { type PageMeta, SITE_NAME } from '#lib/meta.ts';

	/** The head tags for a public page: its title and description, canonical address, and what link previews show. */
	let { meta }: { meta: PageMeta } = $props();
</script>

<svelte:head>
	<title>{meta.documentTitle ?? `${meta.title} · ${SITE_NAME}`}</title>
	<meta name="description" content={meta.description} />
	<link rel="canonical" href={meta.url} />
	{#if meta.noindex}<meta name="robots" content="noindex" />{/if}
	<meta property="og:site_name" content={SITE_NAME} />
	<meta property="og:type" content={meta.type} />
	<meta property="og:title" content={meta.title} />
	<meta property="og:description" content={meta.description} />
	<meta property="og:url" content={meta.url} />
	{#if meta.image}
		<meta property="og:image" content={meta.image.url} />
		{#if meta.image.width}
			<meta property="og:image:width" content={`${meta.image.width}`} />
			<meta property="og:image:height" content={`${meta.image.height}`} />
		{/if}
		<meta property="og:image:alt" content={meta.image.alt} />
		<meta name="twitter:image:alt" content={meta.image.alt} />
	{/if}
	{#if meta.video}
		<meta property="og:video" content={meta.video.url} />
		<meta property="og:video:secure_url" content={meta.video.url} />
		<meta property="og:video:type" content="video/mp4" />
		<meta property="og:video:width" content={`${meta.video.width}`} />
		<meta property="og:video:height" content={`${meta.video.height}`} />
	{/if}
	<!-- The site's cards are wide, which X shows large; a profile's square avatar fits the small card. -->
	<meta name="twitter:card" content="summary{meta.image?.width ? '_large_image' : ''}" />
</svelte:head>
