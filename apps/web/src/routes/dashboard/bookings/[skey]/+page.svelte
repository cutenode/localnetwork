<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { ArrowLeft, CalendarCheck, Megaphone, NotebookPen, Send } from '@lucide/svelte';
	import { tick } from 'svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import Handle from '#lib/components/Handle.svelte';
	import StaffReads from '#lib/components/StaffReads.svelte';
	import StatusPill from '#lib/components/StatusPill.svelte';
	import { type BookingAction, bookingActions, bookingGroup, datePassed, isBookedSide } from '#lib/bookings.page-only.ts';
	import { accountLabel, formatDateTime, formatShowDate, nightLabel } from '#lib/format.ts';
	import { addressOf } from '#lib/places.ts';
	import { resolved } from '#lib/resolved.svelte.ts';
	import { BOOKING_STATUSES, FEE_TIERS, labelFor, SET_TYPES } from '#lib/taxonomy/options.ts';
	import Card from '@localnetwork/ui/Card.svelte';
	import Tag from '@localnetwork/ui/Tag.svelte';
	import type { BookingEventView } from '#lib/types.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	// Undefined until the directory answers, and null when it can't say.
	const act = resolved(() => data.performer, undefined);

	const thread = $derived({ ...data.thread, performer: act.value ?? null });

	const me = $derived(data.viewer?.did ?? '');

	// The inquiry carries the show; it goes in the rail instead of inside the first message.
	const show = $derived(data.events.find((event) => event.kind === 'inquiry' && event.show)?.show);

	const budget = $derived(show?.budget ? `${show.budget.amount.toLocaleString('en')} ${show.budget.currency}` : show?.budgetTier ? labelFor(FEE_TIERS, show.budgetTier) : null);

	const set = $derived(show?.setType ? `${labelFor(SET_TYPES, show.setType)}${show.setMinutes ? `, ${show.setMinutes} min` : ''}` : show?.setMinutes ? `${show.setMinutes} min` : null);

	const details = $derived(
		[
			['Date', show?.date ? formatShowDate(show.date, true) : null],
			['Venue', [show?.venue, addressOf(show?.location)?.locality].filter(Boolean).join(', ')],
			['Capacity', show?.capacity?.toLocaleString('en')],
			['Budget', budget],
			['Set', set]
		].filter((row): row is [string, string] => Boolean(row[1]))
	);

	let draft = $state('');

	let sending = $state(false);

	const roleOf = (did: string) => thread.participants.find((p) => p.did === did)?.role;

	const role = $derived(roleOf(me));

	// Staff outside the thread read it through the site and can't write in it.
	const staff = $derived(!role);

	const group = $derived(bookingGroup(thread, me));

	// The promoter can confirm an open inquiry only once the side being booked has written in the thread, as the server checks.
	const answered = $derived(data.events.some((event) => isBookedSide(roleOf(event.author.did))));

	const actions = $derived(role ? bookingActions(role, thread.status, answered) : []);

	// Only a confirmed booking can be cancelled, so a cancelled one that never was is an inquiry someone took back.
	const withdrawn = $derived(thread.status === 'cancelled' && !data.events.some((event) => event.status === 'confirmed'));

	// Declined and cancelled already say how it ended, so a date going by adds nothing. A confirmed one shows both.
	const ended = $derived(thread.status === 'declined' || thread.status === 'cancelled');

	/** The settling change waiting for its confirm. */
	let pending = $state<BookingAction>();

	let submitting = $state(false);

	/** Which form sent last, so its error shows by it; none without JavaScript, when the error shows up top. */
	let sent = $state<'status' | 'message'>();

	const formError = $derived(form && 'error' in form ? form.error : undefined);

	/** Read out once a change lands; the pill and the conversation show it. */
	let announced = $state('');

	/** Where focus goes when the button it was on leaves. */
	let statusHeading = $state<HTMLElement>();

	const back = async () => {
		await tick();
		statusHeading?.focus();
	};

	const announcedShow = $derived(data.links.announcedShow);

	// A confirmed booking is a show the DJ can announce, once, filled in from these details.
	const canAnnounce = $derived(thread.status === 'confirmed' && !announcedShow && role === 'performer');

	// Whoever announced the show edits it from here; everyone else finds it with the performer's other shows.
	const announcedHref = $derived(announcedShow && thread.performer ? (announcedShow.did === me ? `/dashboard/shows/${announcedShow.rkey}` : `${thread.performer.href}#shows`) : null);

	const ghost = 'rounded-md bg-well motion-safe:animate-pulse';
</script>

<svelte:head><title>{thread.title ?? 'Booking'} · Local Network</title></svelte:head>

<!-- The name fills in when the directory answers. `fallback` stands in when it doesn't. `linked` makes it a link to their public page. -->
{#snippet actName(fallback: string, linked = false)}
	{#if thread.performer}{#if linked}<a class="link" href={thread.performer.href}>{thread.performer.name}</a>{:else}{thread.performer.name}{/if}{:else if act.value === undefined}<span class={['inline-block h-3 w-20', ghost]}></span>{:else}{fallback}{/if}
{/snippet}

<!-- The performer speaks as itself, so a promoter reads its name and not whichever of its people wrote (docs/adr/0004). -->
{#snippet author(event: BookingEventView)}
	{#if role === 'promoter' && isBookedSide(roleOf(event.author.did))}
		<span class="text-muted">{@render actName('The act')}</span>
	{:else}
		<Handle account={event.author} class="text-muted" />
	{/if}
{/snippet}

<div class="flex max-w-5xl flex-col gap-6 sm:gap-8">
	<header class="flex flex-col gap-3">
		<a href="/dashboard/bookings" class="inline-flex min-h-6 items-center gap-1.5 self-start text-small text-muted no-underline hover:text-fg"><ArrowLeft class="size-4" aria-hidden="true" />Bookings</a>
		<div class="flex flex-col gap-1">
			<div class="flex min-w-0 flex-col gap-1">
				<h1 class="text-heading">{thread.title ?? 'Booking inquiry'}</h1>
				<p class="min-h-lh text-body text-muted">
					{#if staff || isBookedSide(role)}
						{#if thread.performer || act.value === undefined}{@render actName('', true)} and{/if}
						<Handle account={thread.promoter} class="text-muted" />
					{:else}
						You and {@render actName('the act', true)}
					{/if}
					{#if thread.showDate}· {nightLabel(thread.showDate)}{/if}
				</p>
			</div>
			{#if group === 'reply'}
				<p class="text-small font-semibold text-warning">Your turn</p>
			{:else if group === 'active'}
				<p class="text-small text-muted">
					Waiting on
					{#if isBookedSide(role)}{accountLabel(thread.promoter)}{:else}{@render actName('the act')}{/if}
				</p>
			{/if}
		</div>
	</header>

	<!-- Without JavaScript, errors come back here; with it, each shows by its own control. -->
	{#if !sent}<FormMessage {form} />{/if}

	<div class="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_17rem] lg:gap-8 xl:grid-cols-[minmax(0,1fr)_20rem]">
		<aside aria-label="Terms and status" class="flex flex-col gap-3 lg:sticky lg:top-below-header lg:col-start-2 lg:row-start-1 lg:self-start">
			<Card as="section" padding="none" class="overflow-hidden">
				<div class="flex flex-col gap-4 p-5">
					<h2 class="text-emphasis">Show details</h2>
					{#if details.length}
						<dl class="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-1">
							{#each details as [label, value] (label)}
								<div class="flex min-w-0 flex-col gap-0.5">
									<dt class="text-caption text-fg-subtle">{label}</dt>
									<dd class="text-small text-fg">{value}</dd>
								</div>
							{/each}
						</dl>
					{:else}
						<p class="text-small text-muted">No details yet.</p>
					{/if}
					{#if show?.genres?.length}
						<div class="flex flex-wrap gap-1.5">{#each show.genres as genre (genre)}<Tag>{genre}</Tag>{/each}</div>
					{/if}
					{#if data.links.plannerShow || announcedHref}
						<p class="flex flex-wrap gap-x-4 gap-y-1 text-small">
							{#if data.links.plannerShow}<a class="link inline-flex items-center gap-1.5" href="/dashboard/planner/shows/{data.links.plannerShow}"><NotebookPen class="size-4" aria-hidden="true" />In your planner</a>{/if}
							{#if announcedHref}<a class="link inline-flex items-center gap-1.5" href={announcedHref}><CalendarCheck class="size-4" aria-hidden="true" />Announced show</a>{/if}
						</p>
					{/if}
				</div>
				<div class="flex flex-col gap-3 border-t border-line bg-sunken p-5">
					<div class="flex flex-wrap items-center gap-2">
						<h2 bind:this={statusHeading} tabindex="-1" class="text-small font-medium text-fg-soft outline-none">Status</h2>
						<StatusPill status={withdrawn ? 'withdrawn' : thread.status} />
						{#if !ended && datePassed(thread)}<StatusPill status="date_passed" />{/if}
						<p role="status" class="sr-only">{announced}</p>
					</div>
					{#if canAnnounce}
						{#if thread.performer}
							<a class="btn-secondary btn-sm" href="/dashboard/shows/new?booking={thread.skey}"><Megaphone class="size-4" aria-hidden="true" />Announce this show</a>
						{:else if act.value === undefined}
							<span class={['h-9', ghost]}></span>
						{:else}
							<p class="text-small text-muted">Try again in a moment to announce this show.</p>
						{/if}
					{/if}
					{#if actions.length}
						<form
							method="POST"
							action="?/status"
							class="flex flex-col gap-3"
							use:enhance={() => {
								submitting = true;
								sent = 'status';

								return async ({ result, update }) => {
									await update();

									// A refused change usually means the other side moved first: reload to show where the thread is now.
									if (result.type === 'failure') {
										await invalidateAll();
										pending = undefined;
									}

									submitting = false;

									if (result.type !== 'success') return;
									announced = `Marked ${labelFor(BOOKING_STATUSES, thread.status).toLowerCase()}`;
									pending = undefined;
									await back();
								};
							}}
						>
							{#if pending?.settles}
								<input name="note" class="input" placeholder="Note for the thread (optional)" aria-label="Note" maxlength="500" />
								<!-- The question takes focus from the button that went, so it's read out and the next tab lands on the choice. -->
								<p tabindex="-1" class="text-small text-fg outline-none" {@attach (element) => element.focus()}>{pending.settles.ask}</p>
								<div class="flex flex-wrap gap-2 lg:flex-col">
									<button name="status" value={pending.status} class={[pending.status === 'confirmed' ? 'btn-primary' : 'btn-danger', 'btn-sm']} disabled={submitting}>{pending.label}</button>
									<button
										type="button"
										class="btn-ghost btn-sm"
										onclick={() => {
											pending = undefined;
											void back();
										}}
										disabled={submitting}>Back</button
									>
								</div>
							{:else}
								<div class="flex flex-wrap gap-2 lg:flex-col">
									{#each actions as action (action.label)}
										{#if action.settles}
											<button type="button" class={[action.status === 'confirmed' ? 'btn-secondary' : 'btn-ghost', 'btn-sm']} onclick={() => (pending = action)}>{action.label}</button>
										{:else}
											<button name="status" value={action.status} class="btn-secondary btn-sm" disabled={submitting}>{action.label}</button>
										{/if}
									{/each}
								</div>
							{/if}
						</form>
					{/if}
					{#if sent === 'status' && formError}<p role="alert" class="notice notice-error">{formError}</p>{/if}
				</div>
			</Card>
			<p class="px-1 text-caption text-fg-subtle">Only the promoter, the act or DJ they asked, and staff can read this. Both sides see when staff do.</p>
			<StaffReads reads={data.receipts} empty="No staff have read this." class="px-1" />
		</aside>

		<section aria-labelledby="conversation" class="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
			<h2 id="conversation" class="text-emphasis lg:sr-only">Conversation</h2>
			{#if data.events.length}
				<ol class="flex flex-col gap-4">
					{#each data.events as event (event.uri)}
						{@const mine = event.author.did === me}
						{#if event.kind === 'status'}
							<li class="text-center text-caption text-fg-subtle">
								{#if mine}<span class="text-muted">You</span>{:else}{@render author(event)}{/if}
								marked it <span class="text-fg-soft">{withdrawn && event.status === 'cancelled' ? 'withdrawn' : event.status}</span>{event.text ? `: ${event.text}` : ''} · {formatDateTime(event.createdAt)}
							</li>
						{:else}
							<li class={['flex flex-col gap-1', mine ? 'items-end' : 'items-start']}>
								<p class="flex gap-1.5 px-1 text-caption text-fg-subtle">{#if !mine}{@render author(event)}<span aria-hidden="true">·</span>{/if}<span>{formatDateTime(event.createdAt)}</span></p>
								<div class={['max-w-[85%] rounded-2xl px-4 py-2.5 sm:max-w-[75%]', mine ? 'rounded-br-sm bg-acc-soft' : 'rounded-bl-sm border border-line bg-card']}>
									<p class="whitespace-pre-line text-fg">{event.text}</p>
								</div>
							</li>
						{/if}
					{/each}
				</ol>
			{:else}
				<p class="text-small text-muted">No messages yet.</p>
			{/if}
			{#if sent === 'message' && formError}<p role="alert" class="notice notice-error">{formError}</p>{/if}
			{#if staff}
				<p class="text-small text-muted">You're reading this as staff.</p>
			{:else}
				<form
					method="POST"
					action="?/message"
					class="card flex items-end gap-2 p-2"
					use:enhance={() => {
						sent = 'message';
						sending = true;

						return async ({ update, result }) => {
							await update();
							sending = false;

							if (result.type === 'success') draft = '';
						};
					}}
				>
					<label class="sr-only" for="text">Message</label>
					<textarea id="text" name="text" class="input max-h-60 min-h-11 flex-1 field-sizing-content resize-none border-transparent bg-transparent py-2.5" placeholder="Write a message…" bind:value={draft} required maxlength="2000"></textarea>
					<button class="btn-primary px-3.5" aria-label="Send" disabled={sending}><Send class="size-4" aria-hidden="true" /><span class="max-sm:hidden">Send</span></button>
				</form>
			{/if}
		</section>
	</div>
</div>
