<script lang="ts">
	import { ExternalLink } from '@lucide/svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import { LINK_KINDS, labelFor } from '#lib/taxonomy/options.ts';
	import { webHref } from '#lib/web-url.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const dj = $derived(data.dj);

	/** A link as people know it: its host and path, without the scheme or a trailing slash. */
	const shortUrl = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
</script>

<div class="border-b border-line">
	<div class="container-page flex flex-col gap-5 py-10 sm:flex-row sm:items-end sm:py-14">
		<Avatar name={dj.name} size="xl" />
		<div class="flex min-w-0 flex-1 flex-col gap-2">
			<h1 class="m-0 text-title font-semibold break-words">{dj.name}</h1>
			<p class="m-0 text-small text-muted">DJ · Not on Local Network yet</p>
		</div>
	</div>
</div>

<div class="container-page flex flex-wrap gap-x-10 gap-y-8 py-10">
	<section aria-labelledby="links" class="flex min-w-0 flex-[999_1_34rem] flex-col gap-3">
		<h2 id="links" class="m-0 text-emphasis font-semibold">Where to find them</h2>
		{#if dj.links.length}
			<ul class="m-0 flex list-none flex-col gap-2 p-0">
				{#each dj.links as link (link.url)}
					<li>
						<a class="card flex items-center gap-3 px-4 py-3 text-fg no-underline hover:border-line-strong" href={webHref(link.url)} rel="noopener noreferrer nofollow" target="_blank">
							<span class="min-w-0 flex-1">
								<span class="block text-small text-muted">{labelFor(LINK_KINDS, link.kind)}</span>
								<span class="block truncate font-medium">{shortUrl(link.url)}</span>
							</span>
							<ExternalLink aria-hidden="true" class="size-4 shrink-0 text-fg-subtle" />
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="card m-0 p-5 text-small text-muted">No links yet.</p>
		{/if}
	</section>
	<aside class="flex min-w-0 flex-[1_1_18rem] flex-col gap-4">
		<section aria-labelledby="booking" class="card flex flex-col gap-3 p-5">
			<h2 id="booking" class="m-0 text-emphasis font-semibold">Can't book yet</h2>
			<p class="m-0 text-small text-fg-soft">A host added {dj.name} to a lineup. They can take bookings here once they claim this page.</p>
		</section>
		<p class="m-0 text-small text-muted">Is this you? <a class="link" href={data.claimHref}>Claim it</a></p>
	</aside>
</div>
