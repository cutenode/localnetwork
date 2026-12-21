<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { Check, Copy, ExternalLink } from '@lucide/svelte';
	import { enhance, type SubmitFunction } from '$app/forms';
	import { page } from '$app/state';
	import type { EventPageView, RsvpState } from '#lib/events.ts';
	import Cover from '#lib/cover/Cover.svelte';
	import { defaultCover, groundOf, INK } from '#lib/cover/render.ts';
	import { asShowDate, nightLabel } from '#lib/format.ts';
	import type { PageMeta } from '#lib/meta.ts';
	import EventCard from '#lib/og/cards/EventCard.svelte';
	import { coverUrl } from '#lib/og/cover-pixels.ts';
	import { cardLook } from '#lib/og/pixels.ts';
	import { CARD } from '#lib/og/style.ts';
	import { EVENT_STATUS, showHours, venueClock, venueDay } from '#lib/shows.ts';
	import { spacePagePath } from '#lib/space-paths.ts';
	import type { CardColors } from '#lib/types.ts';
	import { webHref } from '#lib/web-url.ts';
	import FormMessage from './FormMessage.svelte';
	import RsvpButtons from './RsvpButtons.svelte';
	import ShareOnBluesky from './ShareOnBluesky.page-only.svelte';
	import VenuePicker from './VenuePicker.svelte';
	import EditMode from './edit/EditMode.svelte';
	import InlineText from './edit/InlineText.svelte';
	import CardColorsField from './form/CardColorsField.svelte';
	import EventMediaFields from './form/EventMediaFields.svelte';
	import LineupFields from './form/LineupFields.svelte';

	/**
	 * An event's page, built in place like its party's: its name, night, venue, party, lineup, tickets, images and what
	 * it's about, and whether the venue has confirmed it (or never did, for its people). In edit mode the same layout has each
	 * part as its field. Times are on the venue's clock, or until there's a venue, on a time zone picked with them; a
	 * save that would move them onto another clock comes back asking whether to keep them as entered or at the same
	 * moments (`view.choice`). An event being made has no `event` yet and draws every field empty. Its people with
	 * events.manage also get, outside edit mode, a private event's `link` to share or reset, and a way to cancel it. While
	 * it takes answers (`rsvp`), everyone gets Going and Interested beside its tickets. A public one's `meta` gives it Share
	 * on Bluesky.
	 */
	let {
		event = null,
		party,
		link = null,
		rsvp = null,
		meta,
		timeZone = 'UTC',
		timeZones = [],
		...edit
	}: Omit<ComponentProps<typeof EditMode>, 'children' | 'name' | 'labels' | 'missing'> & {
		event?: EventPageView | null;
		/** The party it's under, with its page, and its space, which a DJ added to the lineup is written for. */
		party: { name: string; href: string; space?: string };
		/** A private event's whole link, token and all, for its people with events.manage. */
		link?: string | null;
		/** Its Going and Interested, while it takes answers. */
		rsvp?: RsvpState | null;
		/** The page's metadata, which Share on Bluesky posts; an event being made has none. */
		meta?: PageMeta;
		/** The time zone an event being made starts on, until it has a venue. */
		timeZone?: string;
		/** The time zones a draft without a venue can be on, sent while editing. */
		timeZones?: string[];
	} = $props();

	const id = $props.id();

	const name = $derived(event?.name ?? 'New event');

	/** What its generated cover is seeded from: its record key, or a stand-in until one being made is saved. */
	const coverKey = $derived(event?.rkey ?? 'new');

	const cover = $derived(defaultCover(coverKey));

	/** Whether its night carries its year: once it's in another year than this one, past or coming. */
	const otherYear = $derived(!!event?.startsAt && event.startsAt.slice(0, 4) !== String(new Date().getFullYear()));

	// Picked here while editing; starts from the saved one, and from it again once a save comes back.
	let venue = $derived(event?.venue ?? null);

	/** The clock its times are on: its venue's, or its own while it has none. */
	const clock = $derived(event ? (event.timeZone ?? 'UTC') : timeZone);

	const zones = $derived(timeZones.includes(clock) ? timeZones : [clock, ...timeZones]);

	const isCancelled = $derived(event?.status === EVENT_STATUS.cancelled);

	/** Its link preview drawn in `colors`, as eventCard and eventCardProps draw it but for its lineup's pictures. */
	const previewCard = (colors: CardColors | null) => ({
		name,
		party: party.name,
		night: event?.startsAt ? nightLabel(asShowDate(event.startsAt)) : '',
		place: venue && [venue.name, venue.locality].filter(Boolean).join(', '),
		cancelled: isCancelled,
		cover: { src: coverUrl(coverKey, CARD.width, CARD.height, colors), ground: cardLook(colors)?.ground ?? groundOf(cover) },
		lineup: (event?.lineup ?? []).filter((entry) => entry.value).map((entry) => ({ name: entry.name, avatar: null }))
	});

	const isPublished = $derived(edit.status !== 'draft');

	const manages = $derived(!!edit.can?.includes('events.manage'));

	const viewer = $derived(edit.viewer === undefined ? page.data.viewer : edit.viewer);

	const path = $derived((edit.url ?? page.url).pathname);

	/** An answer that didn't go through without scripts: it comes back with the answer, which a save's refusal never has. */
	const answered = $derived(edit.form?.values && 'answer' in edit.form.values ? edit.form : null);

	const missing = $derived([...(event ? [] : ['a name']), ...(event?.venue ? [] : ['a venue']), ...(event?.startsAt ? [] : ['a date'])]);

	const labels = { name: 'Name', description: 'About', date: 'Date', start: 'Starts', end: 'Ends', tickets: 'Ticket link', audience: 'Who can see it' };

	const AUDIENCES = [
		{ value: 'public', label: 'Public', hint: 'Anyone can find it once the venue lists it' },
		{ value: 'private', label: 'Private', hint: 'Only people with its link can open it' }
	];

	let copied = $state(false);

	/** How cancelling or resetting the link is sent: SvelteKit's enhance, unless a harness answers for the server. */
	const send = $derived(edit.enhance ?? enhance);

	/** Why cancelling or resetting the link didn't go through, which stays until the next try. */
	let problem = $state('');

	async function copyLink() {
		if (!link) return;

		try {
			await navigator.clipboard.writeText(link);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}

	/** Asks `question` before sending, since neither can be taken back, and keeps a refusal beside the button. */
	const confirmed =
		(question: string): SubmitFunction<undefined, { error: string }> =>
		({ cancel }) => {
			if (!confirm(question)) return cancel();

			return async ({ result, update }) => {
				problem = result.type === 'failure' ? (result.data?.error ?? '') : '';

				if (result.type !== 'failure') await update();
			};
		};
</script>

<EditMode {...edit} form={answered ? null : edit.form} {name} {labels} {missing}>
	{#snippet children(view)}
		{#if edit.status === 'draft' && !view.visitor}<div class="container-page pt-6"><p class="notice notice-info">This is a draft. Only the party's people can see it.</p></div>{/if}
		<div class="border-b border-line">
			<div class="container-page flex flex-col gap-5 py-6 sm:py-10">
				<!-- The cover with the night on it: its date in the corner and its name along the foot, over a fade into the cover's ground. -->
				<!-- Its text scales with the cover (text-cover, in container units, by --cover-ratio), and the name clips at two
				     lines. While editing, the box grows taller rather than cut the field off: a box with an aspect ratio and
				     nothing clipping it is at least as tall as what's in it. -->
				<div class="@container relative flex aspect-4/3 flex-col justify-end [--cover-ratio:4/3] sm:aspect-3/1 sm:[--cover-ratio:3]" style:color={INK}>
					<Cover {cover} kind="banner" class="absolute inset-0 h-full rounded-sm" />
					<div class="pointer-events-none absolute inset-x-0 bottom-0 h-3/4 rounded-b-sm" style:background="linear-gradient(transparent, color-mix(in srgb, {groundOf(cover)} 85%, transparent))"></div>
					{#if event?.startsAt && !view.editing}<time datetime={event.startsAt} class="absolute top-3 start-3 rounded-xs bg-fg px-2.5 py-1 text-cover-tag font-extrabold text-bg sm:top-5 sm:start-5">{nightLabel(asShowDate(event.startsAt), otherYear)}</time>{/if}
					<div class="pointer-events-none relative flex flex-col gap-2 px-4 pt-14 pb-4 sm:px-6 sm:pt-18 sm:pb-6" style:text-shadow="0 1px 18px {groundOf(cover)}">
						<p class="pointer-events-auto text-small font-medium"><a class="underline decoration-current/40 underline-offset-4 hover:decoration-current" href={party.href}>{party.name}</a></p>
						<h1 class={['pointer-events-auto text-cover text-balance wrap-anywhere', !view.editing && 'line-clamp-2 pb-[0.12em]', isCancelled && !view.editing && 'line-through opacity-70']}>
							{#if view.editing}<InlineText name="name" label="Name" required placeholder="Event name" value={view.value('name', event?.name ?? '')} error={view.error('name')} readonly={view.busy} class="text-cover" />{:else}{event?.name}{/if}
						</h1>
					</div>
				</div>
				{#if event && !view.editing}
					<!-- Going and Interested wrap under the venue when both don't fit, so a wide notice can't squeeze it to nothing. -->
					<div class="flex flex-col gap-4 px-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-6">
						<div class="flex min-w-0 flex-col gap-0.5 sm:flex-[999_1_15rem]">
							<p class="flex flex-wrap items-center gap-2 text-emphasis font-bold">
								{#if event.venue}<a class="entity-link" href={spacePagePath('venue', event.venue.skey, event.venue.name)}>{event.venue.name}</a>{/if}
								{#if isCancelled}
									<span class="pill bg-raised text-critical">Cancelled</span>
								{:else}
									{#if event.status === EVENT_STATUS.rescheduled}<span class="pill bg-raised text-fg-soft">New date</span>{/if}
									{#if event.venue && isPublished}<span class={['pill', event.confirmed ? 'bg-raised text-good' : 'bg-well text-muted']}>{event.neverConfirmed ? 'Never confirmed' : event.confirmed ? 'Confirmed' : 'Waiting for the venue'}</span>{/if}
								{/if}
								{#if event.audience === 'private' && !view.visitor}<span class="pill bg-well text-muted">Private</span>{/if}
							</p>
							<!-- Where and when, as a show card puts them under its art: the town, then the hours on its clock. -->
							<p class="text-body text-muted">
								{#each [event.venue && (event.venue.locality ?? event.venue.country), event.startsAt && showHours({ startsAt: event.startsAt, endsAt: event.endsAt }), event.startsAt && !event.venue && clock].filter(Boolean) as part, index (index)}{#if index}{', '}{/if}<span>{part}</span>{/each}
							</p>
						</div>
						{#snippet actions()}
							{#if event?.tickets && !isCancelled}<a class="btn-primary self-start sm:self-auto" href={webHref(event.tickets)} rel="noopener noreferrer nofollow" target="_blank">Tickets<ExternalLink aria-hidden="true" class="size-4" /></a>{/if}
							<ShareOnBluesky {meta} class="self-start sm:self-auto" />
						{/snippet}
						{#if rsvp}
							<RsvpButtons {rsvp} loginHref={viewer ? undefined : `/login?next=${encodeURIComponent(`${path}#rsvp`)}`} did={viewer?.did} next={path} refused={answered} enhance={send}>{@render actions()}</RsvpButtons>
						{:else}
							{@render actions()}
						{/if}
					</div>
				{/if}
			</div>
		</div>

		<!-- In from the page's edge as far as the name sits in from the cover's, so the cover frames what's under it. -->
		<div class="container-page"><div class="flex flex-wrap gap-x-10 gap-y-8 px-4 py-10 sm:px-6">
			<div class="flex min-w-0 flex-[999_1_34rem] flex-col gap-8">
				{#if view.editing}
					<InlineText name="description" label="About" multiline placeholder="What the night is about" value={view.value('description', event?.description ?? '')} error={view.error('description')} readonly={view.busy} class="text-body text-fg-soft" />
					<section aria-labelledby="{id}-where" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-where" class="section-title">Where</h2>
						<VenuePicker id="{id}-venue" bind:value={venue} />
					</section>
					<section aria-labelledby="{id}-when" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-when" class="section-title">When</h2>
						{#if view.choice}
							<div class="notice notice-info flex flex-col gap-3">
								<p>{view.choice.question}</p>
								<!-- A publish that was asked this publishes once it's answered. -->
								{#if view.value('publish', '') === 'on'}<input type="hidden" name="publish" value="on" />{/if}
								<div class="flex flex-wrap gap-2">
									{#each view.choice.options as option (option.value)}<button type="submit" name={view.choice.name} value={option.value} class="btn-secondary btn-sm" disabled={view.busy}>{option.label}</button>{/each}
								</div>
							</div>
						{/if}
						<div class="grid gap-3 sm:grid-cols-3">
							<div><label class="label" for="{id}-date">Date</label><input id="{id}-date" type="date" name="date" class="input" value={view.value('date', event?.startsAt ? venueDay(event.startsAt) : '')} readonly={view.busy} /></div>
							<div><label class="label" for="{id}-start">Starts</label><input id="{id}-start" type="time" name="start" class="input" value={view.value('start', event?.startsAt ? venueClock(event.startsAt) : '')} readonly={view.busy} /></div>
							<div><label class="label" for="{id}-end">Ends</label><input id="{id}-end" type="time" name="end" class="input" value={view.value('end', event?.endsAt ? venueClock(event.endsAt) : '')} readonly={view.busy} /></div>
						</div>
						{#if !venue}
							<div>
								<label class="label" for="{id}-zone">Time zone</label>
								<select id="{id}-zone" name="timeZone" class="input" disabled={view.busy}>
									{#each zones as zone (zone)}<option value={zone} selected={zone === view.value('timeZone', clock)}>{zone}</option>{/each}
								</select>
							</div>
						{/if}
						<p class="m-0 hint">{venue ? "On the venue's clock. " : ''}An end before the start is the next morning.</p>
					</section>
					<section aria-labelledby="{id}-lineup" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-lineup" class="section-title">Lineup</h2>
						<LineupFields saved={event?.lineup} error={view.error('performer')} readonly={view.busy} party={party.space ?? null} />
					</section>
					<section aria-labelledby="{id}-media" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-media" class="section-title">Images</h2>
						<EventMediaFields saved={event?.media} error={view.error('mediaAlt')} readonly={view.busy} />
					</section>
					<section aria-labelledby="{id}-tickets" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-tickets" class="section-title">Tickets</h2>
						<input type="url" name="tickets" class="input" maxlength="2000" placeholder="https://" aria-label="Ticket link" value={view.value('tickets', event?.tickets ?? '')} readonly={view.busy} />
					</section>
					<section aria-labelledby="{id}-card" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-card" class="section-title">Link preview</h2>
						<CardColorsField name={coverKey} saved={event?.cardColors}>
							{#snippet preview(colors)}<EventCard {...previewCard(colors)} />{/snippet}
						</CardColorsField>
					</section>
					<section aria-labelledby="{id}-audience" class="card flex flex-col gap-3 p-5">
						<h2 id="{id}-audience" class="section-title">Who can see it</h2>
						<fieldset class="flex flex-col gap-3">
							<legend class="sr-only">Who can see it</legend>
							{#each AUDIENCES as option (option.value)}
								<label class="flex items-start gap-2.5">
									<input type="radio" class="checkbox mt-1 rounded-full" name="audience" value={option.value} checked={view.value('audience', event?.audience ?? 'public') === option.value} />
									<span class="flex flex-col">
										<span class="text-body text-fg">{option.label}</span>
										<span class="text-small text-muted">{option.hint}</span>
									</span>
								</label>
							{/each}
						</fieldset>
					</section>
				{:else if event}
					{#if event.description}<p class="text-body whitespace-pre-line text-fg-soft">{event.description}</p>{/if}
					{#if event.lineup.length}
						<section aria-labelledby="{id}-lineup" class="flex flex-col gap-3">
							<h2 id="{id}-lineup" class="section-title">Lineup</h2>
							<ul class="flex flex-col divide-y divide-line">
								{#each event.lineup as entry, index (index)}
									<li class="flex items-baseline justify-between gap-3 py-2.5">
										{#if entry.href}<a class="link text-emphasis font-medium" href={entry.href}>{entry.name}</a>{:else}<span class="text-emphasis font-medium">{entry.name}</span>{/if}
										{#if entry.start}<span class="shrink-0 font-mono text-small text-muted">{entry.end ? `${entry.start} to ${entry.end}` : entry.start}</span>{/if}
									</li>
								{/each}
							</ul>
						</section>
					{/if}
					{#if event.media.length}
						<!-- Each at its own shape, so a portrait flyer shows whole. -->
						<section aria-labelledby="{id}-media" class="flex flex-col gap-3">
							<h2 id="{id}-media" class="section-title">Images</h2>
							<ul class="grid items-start gap-4 sm:grid-cols-2">
								{#each event.media as picture, index (index)}
									<li><img src={picture.src} alt={picture.alt} width={picture.width} height={picture.height} loading="lazy" class="h-auto w-full rounded-sm" /></li>
								{/each}
							</ul>
						</section>
					{/if}
				{/if}
			</div>

			{#if manages && !view.editing && !view.visitor && (link || (isPublished && !isCancelled))}
				<aside class="flex min-w-0 flex-[1_1_18rem] flex-col gap-6">
					{#if link}
						<section aria-labelledby="{id}-link" class="card flex flex-col gap-3 p-5">
							<h2 id="{id}-link" class="section-title">Private link</h2>
							<input class="input font-mono text-small" readonly value={link} aria-label="Private link" onfocus={(focused) => focused.currentTarget.select()} />
							<p class="m-0 hint">Anyone with this link can open it.</p>
							<div class="flex flex-wrap gap-2">
								<button type="button" class="btn-secondary btn-sm" onclick={copyLink}>{#if copied}<Check class="size-4" />Copied{:else}<Copy class="size-4" />Copy link{/if}</button>
								<form method="POST" action="?/resetLink" use:send={confirmed('Reset the link? The old one stops working.')}>
									<button class="btn-ghost btn-sm">Reset link</button>
								</form>
							</div>
						</section>
					{/if}
					{#if isPublished && !isCancelled}
						<form method="POST" action="?/cancel" use:send={confirmed(`Cancel ${name}? It stays listed, marked Cancelled.`)}>
							<input type="hidden" name="cid" value={edit.version} />
							<button class="btn-ghost btn-sm text-critical">Cancel event</button>
						</form>
					{/if}
					<FormMessage form={{ error: problem }} />
				</aside>
			{/if}
		</div></div>
	{/snippet}
</EditMode>
