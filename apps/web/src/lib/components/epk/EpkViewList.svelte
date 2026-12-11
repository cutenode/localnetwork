<script lang="ts">
	import { Trash2 } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import Handle from '#lib/components/Handle.svelte';
	import { type EpkViewReceipt, pressKitPath } from '#lib/epk.ts';
	import { formatDateTime } from '#lib/format.ts';

	/**
	 * Who opened the rest of a performer's press kits, for the people who manage them, newest first. Each receipt can be
	 * deleted, and every one goes after `retentionDays`. `href` is the performer's page, which its press kits are under,
	 * and `performer` its URI, which says whose receipt a delete is for on a page listing several performers'.
	 */
	let { views, href, retentionDays, performer }: { views: Promise<EpkViewReceipt[]>; href: string; retentionDays: number; performer: string } = $props();

	const id = $props.id();
</script>

<section aria-labelledby="{id}-views" class="flex flex-col gap-3">
	<div class="flex flex-col gap-1">
		<h2 id="{id}-views" class="text-heading">Views</h2>
		<p class="text-small text-muted">Who opened the rest of a press kit. Kept for {retentionDays} days.</p>
	</div>
	{#await views}
		<div role="status" aria-busy="true" aria-label="Loading views" class="flex flex-col gap-2">
			<div class="h-12 animate-pulse rounded-lg bg-card"></div>
			<div class="h-12 animate-pulse rounded-lg bg-card"></div>
		</div>
	{:then list}
		{#if list.length}
			<ul class="flex flex-col">
				{#each list as view (view.id)}
					<li class="flex items-center justify-between gap-3 border-t border-line py-3 last:border-b">
						<p class="flex min-w-0 flex-col text-small">
							<span class="min-w-0 [overflow-wrap:anywhere]"><Handle account={view.viewer} />{' '}<span class="text-muted">viewed</span>{' '}<a class="link" href={pressKitPath(href, view.epk.rkey)}>{view.epk.title}</a></span>
							<time class="text-caption text-fg-subtle" datetime={view.viewedAt}>{formatDateTime(view.viewedAt)}</time>
						</p>
						<form method="POST" action="?/forgetView" use:enhance>
							<input type="hidden" name="view" value={view.id} />
							<input type="hidden" name="performer" value={performer} />
							<button class="btn-ghost btn-sm" aria-label="Delete this view of {view.epk.title}"><Trash2 class="size-4" />Delete</button>
						</form>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-small text-muted">No views yet.</p>
		{/if}
	{:catch}
		<p role="alert" class="notice notice-error">Couldn't load the views. Reload the page to try again.</p>
	{/await}
</section>
