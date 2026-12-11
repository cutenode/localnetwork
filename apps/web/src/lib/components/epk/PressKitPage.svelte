<script module lang="ts">
	import type { BasicsSection, PerformerSection } from '#lib/types.ts';

	/** Who a press kit is for: a DJ, with the page fields it falls back on, and what kind of performer, in words. */
	export type KitPerformer = PerformerSection &
		Pick<BasicsSection, 'name' | 'bio' | 'pronouns' | 'location'> & { kind: string; avatarUrl: string | null };
</script>

<script lang="ts">
	import { ArrowLeft, Check, Copy, Printer, Quote } from '@lucide/svelte';
	import type { Snippet } from 'svelte';
	import { page } from '$app/state';
	import Avatar from '#lib/components/Avatar.svelte';
	import DjSets from '#lib/components/DjSets.svelte';
	import DjStats from '#lib/components/DjStats.svelte';
	import PerformerFacts from '#lib/components/PerformerFacts.svelte';
	import type { DjActivity } from '#lib/dj.ts';
	import type { EpkAccessState, EpkContent, EpkView } from '#lib/epk.ts';
	import { formatDate, placeLabel } from '#lib/format.ts';
	import { webHref } from '#lib/web-url.ts';
	import EpkAccessCard from './EpkAccessCard.svelte';
	import EpkMixes from './EpkMixes.svelte';
	import EpkPhotos from './EpkPhotos.svelte';

	/**
	 * A press kit published as records: the public part for everyone, and the rest for the people who manage it and the
	 * people they let in. It reads like a document and prints on white. Someone without access gets the card that says
	 * how to ask, which links to `askHref`.
	 */
	let {
		epk,
		content,
		access,
		performer,
		base,
		back,
		askHref,
		dj,
		inquiryHref = null,
		tracklistHref = () => null,
		actions
	}: {
		epk: EpkView;
		/** The private part, for someone who can see it. */
		content: EpkContent | null;
		access: EpkAccessState;
		performer: KitPerformer;
		/** The press kit's own page, which its link and photos go by. */
		base: string;
		/** The list of the performer's press kits. */
		back: { href: string; label: string };
		askHref: string;
		/** The library stats and sets of the DJ, streamed. */
		dj?: DjActivity[] | Promise<DjActivity[]>;
		/** Where to send an inquiry instead, when the press kit has no contact details. */
		inquiryHref?: string | null;
		/** A mix's tracklist page, when it has one. */
		tracklistHref?: (url: string) => string | null;
		/** The buttons for the people who manage it, before Copy link. */
		actions?: Snippet;
	} = $props();

	const record = $derived(epk.record);

	const mixes = $derived([...(record.mixes ?? []), ...(content?.mixes ?? []).map((mix) => ({ ...mix, onRequest: true }))]);

	const photos = $derived([...(record.photos ?? []), ...(content?.photos ?? []).map((photo) => ({ ...photo, onRequest: true }))]);

	const place = $derived(performer.location && placeLabel({ location: performer.location }));

	let copied = $state(false);

	async function copyLink() {
		try {
			await navigator.clipboard.writeText(`${page.url.origin}${base}`);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}
</script>

<div class="container-page flex flex-wrap items-center justify-between gap-3 pt-6 print:hidden">
	<a href={back.href} class="menu-link inline-flex items-center gap-1.5 text-small"><ArrowLeft class="size-4" />{back.label}</a>
	<div class="flex flex-wrap gap-2">
		{@render actions?.()}
		<button type="button" class="btn-secondary btn-sm" onclick={copyLink}>{#if copied}<Check class="size-4" />Copied{:else}<Copy class="size-4" />Copy link{/if}</button>
		<button type="button" class="btn-primary btn-sm" onclick={() => window.print()}><Printer class="size-4" />Print or save as PDF</button>
	</div>
</div>

<article class="mx-auto flex w-full max-w-208 flex-col gap-12 px-4 py-10 sm:px-8 print:max-w-none print:gap-8 print:px-0 print:py-0">
	<header class="flex flex-col gap-5 border-b border-line pb-10 print:pb-6">
		<p class="section-title">Press kit · {record.title} · Updated {formatDate(record.updatedAt ?? record.createdAt)}</p>
		<div class="flex flex-col gap-5 sm:flex-row sm:items-center">
			<Avatar src={performer.avatarUrl} name={performer.name} size="xl" />
			<div class="flex min-w-0 flex-col gap-2">
				<h1 class="text-title">{performer.name}</h1>
				{#if record.headline ?? performer.tagline}<p class="text-lede text-fg-soft">{record.headline ?? performer.tagline}</p>{/if}
				<p class="text-small text-muted">{[performer.kind, place, performer.pronouns].filter(Boolean).join(' · ')}</p>
			</div>
		</div>
		{#if performer.genres?.length}<p class="text-label text-muted">{performer.genres.join(' · ')}</p>{/if}
	</header>

	<div class="flex flex-wrap gap-x-12 gap-y-10">
		<section aria-labelledby="epk-bio" class="flex min-w-0 flex-[999_1_26rem] flex-col gap-3">
			<h2 id="epk-bio" class="text-heading">Bio</h2>
			<p class="whitespace-pre-line text-fg-soft">{content?.bio ?? record.bio ?? performer.bio ?? performer.tagline ?? `${place ? `${performer.kind} from ${place}` : performer.kind}.`}</p>
			{#if performer.highlights?.length}
				<h3 class="mt-4 section-title">Highlights</h3>
				<ul class="flex flex-col gap-2">
					{#each performer.highlights as highlight, index (index)}<li class="border-l-2 border-line-strong pl-3 text-fg-soft">{highlight}</li>{/each}
				</ul>
			{/if}
		</section>
		<aside aria-labelledby="epk-facts" class="flex min-w-0 flex-[1_1_15rem] flex-col gap-4">
			<h2 id="epk-facts" class="section-title">At a glance</h2>
			<PerformerFacts {performer} />
		</aside>
	</div>

	{#if mixes.length}
		<section aria-labelledby="epk-mixes" class="flex flex-col gap-4">
			<h2 id="epk-mixes" class="text-heading">Mixes</h2>
			<EpkMixes {mixes} {tracklistHref} />
		</section>
	{/if}

	{#if photos.length}
		<section aria-labelledby="epk-photos" class="flex flex-col gap-4">
			<h2 id="epk-photos" class="text-heading">Photos</h2>
			<EpkPhotos {photos} base="{base}/photos" />
		</section>
	{/if}

	{#await dj then accounts}
		{#each accounts ?? [] as account (account.did)}
			{@const whose = (accounts?.length ?? 0) > 1 ? ` · @${account.handle}` : ''}
			{#if account.profile}
				<section aria-labelledby="epk-sound-{account.did}" class="flex flex-col gap-4 print:break-inside-avoid">
					<h2 id="epk-sound-{account.did}" class="text-heading">Sound{#if whose}<span class="font-sans">{whose}</span>{/if}</h2>
					<DjStats profile={account.profile} />
				</section>
			{/if}
			{#if account.sets.length}
				<section aria-labelledby="epk-sets-{account.did}" class="flex flex-col gap-4">
					<h2 id="epk-sets-{account.did}" class="text-heading">Recent sets{#if whose}<span class="font-sans">{whose}</span>{/if}</h2>
					<DjSets sets={account.sets} handle={account.handle} limit={6} />
				</section>
			{/if}
		{/each}
	{/await}

	{#if content}
		{#if content.quotes?.length}
			<section aria-labelledby="epk-quotes" class="flex flex-col gap-4">
				<h2 id="epk-quotes" class="text-heading">Press</h2>
				<ul class="flex flex-col gap-5">
					{#each content.quotes as quote, index (index)}
						<li class="flex gap-3">
							<Quote class="mt-1 size-4 shrink-0 text-fg-subtle" aria-hidden="true" />
							<figure class="flex flex-col gap-1">
								<blockquote class="text-lede text-fg-soft">{quote.text}</blockquote>
								<figcaption class="text-small text-muted">{#if quote.url}<a class="link" href={webHref(quote.url)} rel="noopener noreferrer nofollow" target="_blank">{quote.source}</a>{:else}{quote.source}{/if}</figcaption>
							</figure>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section aria-labelledby="epk-booking" class="card flex flex-col gap-4 p-5 print:break-inside-avoid">
			<h2 id="epk-booking" class="text-heading">Booking</h2>
			{#if content.contact || content.techRider}
				<dl class="grid gap-4 text-small sm:grid-cols-2">
					{#if content.contact?.email}<div><dt class="section-title">Email</dt><dd class="mt-1"><a class="link" href="mailto:{content.contact.email}">{content.contact.email}</a></dd></div>{/if}
					{#if content.contact?.phone}<div><dt class="section-title">Phone</dt><dd class="mt-1">{content.contact.phone}</dd></div>{/if}
					{#if content.contact?.note}<div class="sm:col-span-2"><dt class="section-title">Note</dt><dd class="mt-1 whitespace-pre-line">{content.contact.note}</dd></div>{/if}
					{#if content.techRider}<div class="sm:col-span-2"><dt class="section-title">Tech rider</dt><dd class="mt-1 whitespace-pre-line">{content.techRider}</dd></div>{/if}
				</dl>
			{:else}
				<p class="text-small text-muted">No contact details in this press kit.{#if inquiryHref}{' '}<a class="link" href={inquiryHref}>Send an inquiry</a> instead.{/if}</p>
			{/if}
		</section>
	{:else if access.kind !== 'manager' && access.kind !== 'granted'}
		<EpkAccessCard {access} name={performer.name} {askHref} />
	{/if}

	<footer class="border-t border-line pt-4 text-caption text-fg-subtle">
		Published on the AT Protocol: <span class="font-mono break-all">{epk.uri}</span>
	</footer>
</article>
