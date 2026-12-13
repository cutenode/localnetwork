<script lang="ts">
	import { ArrowLeft } from '@lucide/svelte';
	import Avatar from '#lib/components/Avatar.svelte';
	import type { EpkAccessState, EpkView } from '#lib/epk.ts';
	import EpkAccessCard from './EpkAccessCard.svelte';

	/** Where someone asks to see the rest of a press kit, or sees they can already, with the way back to it at `kitHref`. */
	let {
		epk,
		performer,
		access,
		kitHref,
		error
	}: {
		epk: EpkView;
		performer: { name: string; avatarUrl: string | null };
		access: EpkAccessState;
		kitHref: string;
		/** What went wrong with the last request. */
		error?: string;
	} = $props();

	const record = $derived(epk.record);
</script>

<svelte:head><title>Ask for {record.title} · Local Network</title></svelte:head>

<div class="flex max-w-208 flex-col gap-8">
	<a href={kitHref} class="menu-link inline-flex w-fit items-center gap-1.5 text-small"><ArrowLeft class="size-4" />Back to the press kit</a>
	<header class="flex items-center gap-4">
		<Avatar src={performer.avatarUrl} name={performer.name} size="lg" />
		<div class="flex min-w-0 flex-col gap-1">
			<p class="m-0 eyebrow text-fg-subtle">Press kit · {performer.name}</p>
			<h1 class="m-0 text-title font-semibold break-words">{record.title}</h1>
			{#if record.headline}<p class="m-0 text-small text-fg-soft">{record.headline}</p>{/if}
		</div>
	</header>
	{#if access.kind === 'granted'}
		<section aria-labelledby="epk-access" class="card flex flex-col gap-3 p-5">
			<h2 id="epk-access" class="m-0 text-emphasis font-semibold">You can see all of it</h2>
			<p class="m-0"><a class="btn-primary btn-sm" href={kitHref}>Open the press kit</a></p>
		</section>
	{:else}
		<EpkAccessCard {access} name={performer.name} {error} />
	{/if}
</div>
