<script lang="ts">
	import EmptyState from '#lib/components/EmptyState.svelte';
	import { HELD_GROUPS } from '#lib/components/HeldRecordList.svelte';
	import LinkRows from '#lib/components/LinkRows.svelte';
	import { formatDate } from '#lib/format.ts';
	import type { HeldRecordView } from '#lib/types.ts';
	import Button from '@localnetwork/ui/Button.svelte';
	import Tag from '@localnetwork/ui/Tag.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** A row per kind, so what's here reads the same whether it's none or many. Only kinds with records open. */
	const rowsFor = (records: HeldRecordView[] | null) =>
		HELD_GROUPS.map(({ kind, label, about }) => {
			const count = records && records.filter((record) => record.kind === kind).length;

			return { label, detail: about, count, href: count ? `/dashboard/account/data/${kind}` : undefined };
		});

	const CAN_DO = [
		['See', 'Every record Local Network holds for you, by type.'],
		['Delete', 'Any of them, one at a time or a whole type.'],
		['Keep', 'Anything you wrote with your own account stays on that account.'],
		["Can't delete", 'Activity, since each entry builds on the last, and booking status changes, which both sides rely on.']
	];
</script>

<svelte:head><title>Your data · Local Network</title></svelte:head>

<div class="flex max-w-3xl flex-col gap-8 sm:gap-10">
	<header class="flex flex-col gap-1">
		<h1 class="text-heading title-cursor">Your data</h1>
		<p class="text-body text-muted">What Local Network wrote for you when your account's server couldn't.</p>
	</header>
	<section aria-labelledby="held" class="flex flex-col gap-3">
		<h2 id="held" class="text-emphasis">Held for you</h2>
		{#await data.records}
			<div role="status" aria-label="Loading your data"><LinkRows rows={rowsFor(null)} /></div>
		{:then records}
			<LinkRows rows={rowsFor(records)} />
		{:catch}
			<EmptyState title="Couldn't load your data" body="Something went wrong on our side. Try again in a minute.">
				<Button variant="secondary" size="sm" href="/dashboard/account/data" data-sveltekit-reload>Try again</Button>
			</EmptyState>
		{/await}
	</section>
	<section aria-labelledby="kept" class="flex flex-col gap-3">
		<div class="flex flex-col gap-1">
			<h2 id="kept" class="text-emphasis">Kept on our server</h2>
			<p class="text-small text-muted">Each browser you're signed in on, so it stays signed in.</p>
		</div>
		<ul class="card divide-y divide-line overflow-hidden" aria-label="Signed-in browsers">
			{#each data.sessions as session, index (index)}
				<li class="flex items-center justify-between gap-3 px-4 py-3 sm:px-5 sm:py-3.5">
					<div class="flex min-w-0 flex-col gap-0.5">
						<p class="text-small font-medium text-fg">{session.browser ?? 'Unknown browser'}</p>
						<p class="text-label text-muted">Signed in {formatDate(session.signedInAt)} · kept until {formatDate(session.expiresAt)}</p>
					</div>
					{#if session.current}<Tag variant="quiet">This browser</Tag>{/if}
				</li>
			{/each}
		</ul>
		<form method="POST" action="/logout?everywhere" class="flex items-center justify-between gap-3 px-4 sm:px-5" onsubmit={(event) => { if (!confirm('Sign out of every browser, this one too?')) event.preventDefault(); }}>
			<p class="min-w-0 text-small text-muted">Lost a device? This signs out all of them, this one too.</p>
			<Button type="submit" variant="secondary" size="sm" class="shrink-0">Sign out everywhere</Button>
		</form>
	</section>
	<section aria-labelledby="can-do" class="flex flex-col gap-3">
		<h2 id="can-do" class="text-emphasis">What you can do</h2>
		<dl class="flex flex-col gap-3 text-small">
			{#each CAN_DO as [verb, what] (verb)}
				<div class="grid gap-x-6 sm:grid-cols-[8rem_minmax(0,1fr)]">
					<dt class="font-medium text-fg">{verb}</dt>
					<dd class="text-muted">{what}</dd>
				</div>
			{/each}
		</dl>
	</section>
</div>
