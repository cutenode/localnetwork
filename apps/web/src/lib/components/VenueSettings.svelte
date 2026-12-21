<script lang="ts">
	import { enhance } from '$app/forms';
	import SpaceCard from '#lib/og/cards/SpaceCard.svelte';
	import { BLOCK_KINDS, labelFor, VENUE_APPROVALS } from '#lib/taxonomy/options.ts';
	import type { CardColors, VenueApproval, VenueRecord } from '#lib/types.ts';
	import { addressLabel, VENUE_PLACE_FIELDS, type VenuePlaceField } from '#lib/venues.ts';
	import CardColorsField from './form/CardColorsField.svelte';
	import HandleInput from './HandleInput.svelte';

	/**
	 * A venue's settings for its owners: its name and address, how events that name it show, when its nights end and its
	 * card colors (with page.edit), and who it blocks (with venue.block). Each section only shows to someone who can change
	 * it. `values` refills the form a refusal came from.
	 */
	let {
		place,
		approval,
		nightEnds,
		cardColors = null,
		can,
		blocks,
		values = {}
	}: {
		place: Pick<VenueRecord, 'name' | 'address'>;
		approval: VenueApproval;
		/** When its nights end, HH:MM on its clock. */
		nightEnds: string;
		cardColors?: CardColors | null;
		can: { edit: boolean; block: boolean };
		blocks: { rkey: string; kind: string; name: string }[];
		values?: { kind?: string; name?: string } & Partial<Record<VenuePlaceField, string>>;
	} = $props();

	const id = $props.id();

	/** The name and address fields, each refilled from a refused edit or else from the venue. */
	const placeValue = (field: VenuePlaceField) =>
		values[field] ?? (field === 'venueName' ? place.name : (place.address[field] ?? ''));
</script>

<div class="flex flex-col gap-6">
	{#if can.edit}
		<section aria-labelledby="{id}-place" class="card flex flex-col gap-4 p-5 sm:p-6">
			<div class="flex flex-col gap-1">
				<h2 id="{id}-place" class="text-emphasis">Name and address</h2>
				<p class="text-small text-muted">A field you change here stops crediting the dataset it came from.</p>
			</div>
			<form method="POST" action="?/place" use:enhance class="grid gap-3 sm:grid-cols-2">
				{#each VENUE_PLACE_FIELDS as field (field.name)}
					<div class={field.name === 'venueName' || field.name === 'street' ? 'sm:col-span-2' : ''}>
						<label class="label" for="{id}-{field.name}">{field.label}</label>
						<input id="{id}-{field.name}" class="input" name={field.name} maxlength={field.max} required={field.required} value={placeValue(field.name)} />
					</div>
				{/each}
				<button class="btn-primary btn-sm self-start sm:col-span-2 sm:justify-self-start">Save</button>
			</form>
		</section>

		<section aria-labelledby="{id}-events" class="card flex flex-col gap-4 p-5 sm:p-6">
			<h2 id="{id}-events" class="text-emphasis">Events that name this venue</h2>
			<form method="POST" action="?/approval" use:enhance class="flex flex-col gap-4">
				<fieldset class="flex flex-col gap-3">
					<legend class="sr-only">How events show</legend>
					{#each VENUE_APPROVALS as option (option.value)}
						<label class="flex items-start gap-2.5">
							<input type="radio" class="checkbox mt-1 rounded-full" name="approval" value={option.value} checked={approval === option.value} />
							<span class="flex flex-col">
								<span class="text-body text-fg">{option.label}</span>
								<span class="text-small text-muted">{option.hint}</span>
							</span>
						</label>
					{/each}
				</fieldset>
				<button class="btn-primary btn-sm self-start">Save</button>
			</form>
		</section>

		<section aria-labelledby="{id}-night" class="card flex flex-col gap-4 p-5 sm:p-6">
			<div class="flex flex-col gap-1">
				<h2 id="{id}-night" class="text-emphasis">When the night ends</h2>
				<p class="text-small text-muted">Events leave listings at this time the morning after. One starting earlier counts as the night before.</p>
			</div>
			<form method="POST" action="?/night" use:enhance class="flex flex-wrap items-end gap-3">
				<div>
					<label class="label" for="{id}-night-ends">Nights end at</label>
					<input id="{id}-night-ends" class="input" type="time" name="nightEnds" min="00:00" max="12:00" required value={nightEnds} />
				</div>
				<button class="btn-primary btn-sm">Save</button>
			</form>
		</section>

		<section aria-labelledby="{id}-card" class="card flex flex-col gap-4 p-5 sm:p-6">
			<div class="flex flex-col gap-1">
				<h2 id="{id}-card" class="text-emphasis">Link preview</h2>
				<p class="text-small text-muted">The card apps show for a link to the venue.</p>
			</div>
			<form method="POST" action="?/card" use:enhance class="flex flex-col gap-4">
				<CardColorsField name={place.name} saved={cardColors}>
					{#snippet preview(colors)}<SpaceCard name={place.name} kind="Venue" place={addressLabel(place.address)} picture={null} nights={[]} {colors} />{/snippet}
				</CardColorsField>
				<button class="btn-primary btn-sm self-start">Save</button>
			</form>
		</section>
	{/if}

	{#if can.block}
		<section aria-labelledby="{id}-blocked" class="card flex flex-col gap-4 p-5 sm:p-6">
			<div class="flex flex-col gap-1">
				<h2 id="{id}-blocked" class="text-emphasis">Blocked</h2>
				<p class="text-small text-muted">Their events here stay waiting for the venue, and their links to it and inquiries naming it don't show. Nobody's told.</p>
			</div>
			{#if blocks.length}
				<ul class="divide-y divide-line">
					{#each blocks as block (block.rkey)}
						<li class="flex items-center justify-between gap-3 py-2.5">
							<span class="min-w-0">
								<span class="block truncate text-fg">{block.name}</span>
								<span class="block text-small text-muted">{labelFor(BLOCK_KINDS, block.kind)}</span>
							</span>
							<form method="POST" action="?/unblock" use:enhance>
								<input type="hidden" name="rkey" value={block.rkey} />
								<button class="btn-ghost btn-sm" aria-label="Unblock {block.name}">Unblock</button>
							</form>
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-small text-muted">Nobody's blocked.</p>
			{/if}
			<form method="POST" action="?/block" use:enhance class="grid gap-3 border-t border-line pt-4 sm:grid-cols-[9rem_minmax(0,1fr)_auto] sm:items-end">
				<div>
					<label class="label" for="{id}-kind">Block a</label>
					<select id="{id}-kind" name="kind" class="input">
						{#each BLOCK_KINDS as kind (kind.value)}
							<option value={kind.value} selected={values.kind === kind.value}>{kind.label}</option>
						{/each}
					</select>
				</div>
				<HandleInput name="name" label="Handle or link" required maxlength={300} placeholder="@handle, or an act's or party's link" value={values.name ?? ''} />
				<button class="btn-secondary">Block</button>
			</form>
		</section>
	{/if}
</div>
