<script lang="ts">
	import { enhance } from '$app/forms';
	import Avatar from '#lib/components/Avatar.svelte';
	import DraftNotice from '#lib/components/DraftNotice.svelte';
	import FormActions from '#lib/components/form/FormActions.svelte';
	import GenreInput from '#lib/components/GenreInput.svelte';
	import PlacePicker from '#lib/components/PlacePicker.svelte';
	import PromotersOnly from '#lib/components/PromotersOnly.svelte';
	import { draftKey, FormDraft } from '#lib/form-draft.page-only.svelte.ts';
	import { formFields } from '#lib/form-fields.svelte.ts';
	import { FEE_TIERS, SET_TYPES } from '#lib/taxonomy/options.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	const draft = new FormDraft(
		() => draftKey(data.viewer, `inquiry:${data.to.uri}:${data.show?.rkey ?? ''}`),
		(element) => Object.fromEntries([...new FormData(element)].filter((entry): entry is [string, string] => !(entry[1] instanceof File)))
	);

	// A restored draft, then what a failed send echoes, then the planner show's details or the defaults.
	const v: Record<string, string> = $derived(draft.values ?? form?.values ?? data.values);

	const fields = $derived(formFields(v));

	let sending = $state(false);
</script>

<svelte:head><title>Inquire with {data.to.name} · Local Network</title></svelte:head>

<div class="flex max-w-3xl flex-col gap-8 sm:gap-10">
	<header class="flex flex-col gap-4">
		<div class="flex items-center gap-4">
			<Avatar src={data.to.avatarUrl} name={data.to.name} />
			<div class="flex min-w-0 flex-col gap-1">
				<h1 class="text-heading">Inquire with {data.to.name}</h1>
				{#if data.to.place}<p class="text-small text-fg-muted">{data.to.place}</p>{/if}
			</div>
		</div>
		{#if data.promoting}<p class="text-body text-fg-muted">This opens a private thread with {data.to.dj ? data.to.name : "the project's managers"}. The details below go first, so they can answer quickly.</p>{/if}
		{#if data.show}<p class="text-small text-fg-muted">Filled in from <a class="link" href="/dashboard/planner/shows/{data.show.rkey}">{data.show.title}</a> in your planner.</p>{/if}
	</header>
	{#if !data.promoting}
		<PromotersOnly title="Only promoters send inquiries" />
	{:else}
	<form
		method="POST"
		class="flex flex-col gap-5"
		{@attach draft.attach}
		use:enhance={({ formElement }) => {
			sending = true;

			return async ({ result, update }) => {
				if (result.type === 'redirect') draft.sent(formElement);
				await update({ reset: false });
				sending = false;
			};
		}}
	>
		<DraftNotice {draft} />
		<div class="card flex flex-col gap-5 p-5 sm:p-6">
		{#key draft.revision}
			<div>
				<label class="label" for="title">Show name</label>
				<input id="title" name="title" class="input" required maxlength="120" bind:value={fields.title} placeholder="Saturday Social at The Lot" />
			</div>
			<div class="grid gap-4 sm:grid-cols-3">
				<div><label class="label" for="date">Date</label><input id="date" type="date" name="date" class="input" bind:value={fields.date} /></div>
				<div><label class="label" for="time">Set time</label><input id="time" type="time" name="time" class="input" bind:value={fields.time} /></div>
				<div><label class="label" for="setMinutes">Set length (min)</label><input id="setMinutes" type="number" min="15" max="720" name="setMinutes" class="input" bind:value={fields.setMinutes} /></div>
			</div>
			<div class="grid gap-4 sm:grid-cols-2">
				<div><label class="label" for="venue">Venue</label><input id="venue" name="venue" class="input" bind:value={fields.venue} /></div>
				<div><label class="label" for="capacity">Capacity</label><input id="capacity" type="number" min="1" name="capacity" class="input" bind:value={fields.capacity} /></div>
			</div>
			<PlacePicker values={v} geocoder={data.geocoder} required={false} missing="Pick the venue's city from the search, so a confirmed booking can be announced with it." />
			<div class="flex flex-col gap-1.5">
				<div class="grid grid-cols-2 gap-4 md:grid-cols-4">
					<div><label class="label" for="budgetAmount">Budget</label><input id="budgetAmount" type="number" min="0" name="budgetAmount" class="input" bind:value={fields.budgetAmount} aria-describedby={data.asks.length ? 'asks' : undefined} /></div>
					<div><label class="label" for="currency">Currency</label><input id="currency" name="currency" class="input font-mono uppercase" maxlength="3" bind:value={fields.currency} /></div>
					<div>
						<label class="label" for="budgetTier">Tier</label>
						<select id="budgetTier" name="budgetTier" class="input"><option value="">Not set</option>{#each FEE_TIERS as option (option.value)}<option value={option.value} selected={v.budgetTier === option.value}>{option.label}</option>{/each}</select>
					</div>
					<div>
						<label class="label" for="setType">Slot</label>
						<select id="setType" name="setType" class="input"><option value="">Not set</option>{#each SET_TYPES as option (option.value)}<option value={option.value} selected={v.setType === option.value}>{option.label}</option>{/each}</select>
					</div>
				</div>
				{#if data.asks.length}<p id="asks" class="hint m-0">{data.asks.join(' ')}</p>{/if}
			</div>
			<div><label class="label" for="genres">Sound of the night</label><GenreInput value={v.genres ?? ''} /></div>
			<div>
				<label class="label" for="message">Message</label>
				<textarea id="message" name="message" class="input min-h-36" required maxlength="2000" placeholder="Tell them about the night, the crowd, and what you'd like from them." bind:value={fields.message}></textarea>
			</div>
		{/key}
		</div>
		<FormActions {form} submitting={sending} kept>
			<a href={data.to.href} class="btn-ghost">Cancel</a>
			<button class="btn-primary" disabled={sending}>{sending ? 'Sending…' : 'Send inquiry'}</button>
		</FormActions>
	</form>
	{/if}
</div>
