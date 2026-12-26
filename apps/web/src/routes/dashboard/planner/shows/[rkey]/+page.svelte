<script lang="ts">
	import { ArrowLeft, Mail, MessagesSquare, Plus, Trash2 } from '@lucide/svelte';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import GenreInput from '#lib/components/GenreInput.svelte';
	import { withDetail } from '#lib/format.ts';
	import { formFields } from '#lib/form-fields.svelte.ts';
	import { FEE_TIERS, SET_TYPES } from '#lib/taxonomy/options.ts';
	import Card from '@localnetwork/ui/Card.svelte';
	import Eyebrow from '@localnetwork/ui/Eyebrow.svelte';
	import Monogram from '@localnetwork/ui/Monogram.svelte';
	import type { PageProps } from './$types';

	type Slot = { performer: string; slot?: string; status?: string };

	let { data, form }: PageProps = $props();

	const performers = $derived(data.performers);

	const details = $derived(data.show?.details);

	// After a failed save, the form shows what was typed instead of the saved show.
	// SAFETY: the save action echoes `{ ...stringValues(form), lineup }`, so every field but `lineup` is submitted text.
	const echoed = $derived(form?.values as Record<string, string> | undefined);

	const v = $derived(
		echoed ?? {
			title: details?.title ?? '',
			date: details?.date?.slice(0, 10) ?? '',
			venue: details?.venue ?? '',
			capacity: details?.capacity?.toString() ?? '',
			budgetTier: details?.budgetTier ?? '',
			setType: details?.setType ?? '',
			genres: details?.genres?.join(', ') ?? '',
			notes: details?.notes ?? ''
		}
	);

	const fields = $derived(formFields(v));

	const lineup = $derived(formFields<Slot[]>(form?.values?.lineup ?? data.show?.lineup ?? []));

	const STATUSES = [
		{ value: 'considering', label: 'Considering' },
		{ value: 'contacted', label: 'Contacted' },
		{ value: 'confirmed', label: 'Confirmed' }
	];

	// Unset until it mounts, so it starts from a performer picked before the page hydrated.
	let adding = $state<string>();

	const addable = $derived(data.saves.filter((save) => !lineup.some((slot) => slot.performer === save.performer)));
</script>

<svelte:head><title>{details?.title ?? 'New show'} · Planner</title></svelte:head>

<div class="flex max-w-3xl flex-col gap-8">
	<a href="/dashboard/planner" class="inline-flex items-center gap-1.5 self-start text-small text-muted no-underline hover:text-fg"><ArrowLeft class="size-4" />Planner</a>
	<header class="flex flex-col gap-3">
		<Eyebrow>{data.isNew ? 'New show' : 'Show'}</Eyebrow>
		<h1 class="text-title">{data.isNew ? 'Plan a show' : details?.title}</h1>
	</header>
	<form method="POST" class="flex flex-col gap-6">
		<FormMessage {form} />
		<Card as="section" class="flex flex-col gap-4 sm:p-6">
			<h2 class="text-emphasis">Details</h2>
			<div><label class="label" for="title">Show name</label><input id="title" name="title" class="input" required maxlength="120" bind:value={fields.title} /></div>
			<div class="grid gap-4 sm:grid-cols-3">
				<div><label class="label" for="date">Date</label><input id="date" type="date" name="date" class="input" bind:value={fields.date} /></div>
				<div><label class="label" for="venue">Venue</label><input id="venue" name="venue" class="input" maxlength="120" bind:value={fields.venue} /></div>
				<div><label class="label" for="capacity">Capacity</label><input id="capacity" type="number" name="capacity" min="1" class="input" bind:value={fields.capacity} /></div>
			</div>
			<div class="grid gap-4 sm:grid-cols-2">
				<div><label class="label" for="budgetTier">Budget</label><select id="budgetTier" name="budgetTier" class="input"><option value="">Not set</option>{#each FEE_TIERS as o (o.value)}<option value={o.value} selected={v.budgetTier === o.value}>{o.label}</option>{/each}</select></div>
				<div><label class="label" for="setType">Main slot</label><select id="setType" name="setType" class="input"><option value="">Not set</option>{#each SET_TYPES as o (o.value)}<option value={o.value} selected={v.setType === o.value}>{o.label}</option>{/each}</select></div>
			</div>
			<div><label class="label" for="genres">Sound</label><GenreInput value={v.genres ?? ''} /></div>
			<div><label class="label" for="notes">Notes</label><textarea id="notes" name="notes" class="input min-h-24 py-2.5" maxlength="2000" bind:value={fields.notes}></textarea></div>
		</Card>
		<Card as="section" class="flex flex-col gap-4 sm:p-6">
			<h2 class="text-emphasis">Lineup</h2>
			{#if lineup.length}
				<ol class="flex flex-col gap-2">
					{#each lineup as slot, index (slot.performer)}
						{@const performer = performers[slot.performer]}
						{@const name = performer?.name ?? 'No longer listed'}
						<!-- A saved show's details go into an inquiry to anyone on it who can be contacted. -->
						{@const inquire = data.show && performer?.inquiry ? `/dashboard/bookings/new?${performer.inquiry}&show=${data.show.rkey}` : null}
						{@const booking = data.bookings[slot.performer]}
						<li class="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-well p-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_9rem_10rem_auto]">
							<input type="hidden" name="slotPerformer" value={slot.performer} />
							<div class="flex min-w-0 basis-[calc(100%-7rem)] items-center gap-2.5">
								<Monogram {name} size="sm" />
								<div class="flex min-w-0 flex-col">
									{#if performer}<a class="truncate text-fg no-underline hover:text-accent" href={performer.href}>{name}</a>{:else}<span class="truncate text-muted">{name}</span>{/if}
									{#if performer?.detail}<span class="truncate text-caption text-muted">{performer.detail}</span>{/if}
								</div>
							</div>
							<div class="ml-auto flex sm:order-last">
								{#if booking}<a class="btn-ghost px-2.5" href="/dashboard/bookings/{booking}" aria-label="Booking with {name}" title="Booking"><MessagesSquare class="size-4" /></a>
								{:else if inquire}<a class="btn-ghost px-2.5" href={inquire} aria-label="Inquire with {name}" title="Inquire"><Mail class="size-4" /></a>{/if}
								<button type="button" class="btn-ghost px-2.5" aria-label="Remove {name}" onclick={() => lineup.splice(index, 1)}><Trash2 class="size-4" /></button>
							</div>
							<input name="slotLabel" class="input min-w-0 grow basis-[calc(50%-0.25rem)]" placeholder="e.g. 23:00–01:00" bind:value={slot.slot} aria-label="Slot" />
							<select name="slotStatus" class="input min-w-0 grow basis-[calc(50%-0.25rem)]" aria-label="Status">
								{#each STATUSES as status (status.value)}<option value={status.value} selected={(slot.status ?? 'considering') === status.value}>{status.label}</option>{/each}
							</select>
						</li>
					{/each}
				</ol>
			{:else}
				<p class="text-small text-muted">Add DJs from your saved list.</p>
			{/if}
			{#if addable.length}
				<div class="flex gap-2">
					<select class="input min-w-0 flex-1" bind:value={adding} aria-label="Add a saved DJ">
						<option value="">Add a saved DJ…</option>
						<!-- An option holds one line of text, so a performer's detail follows their name there. -->
						{#each addable as save (save.rkey)}{@const performer = performers[save.performer]}<option value={save.performer}>{performer ? withDetail(performer.name, performer.detail) : save.performer}</option>{/each}
					</select>
					<button type="button" class="btn-secondary" disabled={!adding} onclick={() => { if (adding) lineup.push({ performer: adding, status: 'considering' }); adding = ''; }}><Plus class="size-4" />Add</button>
				</div>
			{/if}
		</Card>
		<div class="flex sm:justify-end"><button class="btn-primary w-full sm:w-auto">Save show</button></div>
	</form>
</div>
