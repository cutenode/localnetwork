<script lang="ts">
	import { Lock } from '@lucide/svelte';
	import { enhance } from '$app/forms';
	import FormMessage from '#lib/components/FormMessage.svelte';
	import StaffReads from '#lib/components/StaffReads.svelte';
	import { formatDate } from '#lib/format.ts';
	import { FEE_TIERS, labelFor } from '#lib/taxonomy/options.ts';
	import type { BookingDetailsPanelData } from '#lib/types.ts';

	type Field = 'bookingEmail' | 'bookingPhone' | 'rateNotes' | 'techRider' | 'hospitality';

	/**
	 * A performer's private booking details: how to reach them, and what each public fee level costs. The people who
	 * answer its bookings edit them, posting to `action`; staff read them, and each staff read shows under them as a
	 * receipt for its people.
	 */
	let {
		panel,
		action = '?/save',
		form = null
	}: {
		panel: BookingDetailsPanelData;
		action?: string;
		/** What the last save came back with. */
		form?: { error?: string; success?: string } | null;
	} = $props();

	const id = $props.id();

	const details = $derived(panel.details);

	const value = (name: Field) => details[name] ?? '';

	const feeName = (fee: { tier: string; label?: string }) => fee.label ?? labelFor(FEE_TIERS, fee.tier);

	let saving = $state(false);
</script>

<section aria-labelledby="{id}-title" class="card flex min-w-0 flex-col gap-5 p-5 sm:p-6">
	<div class="flex flex-col gap-1.5">
		<h2 id="{id}-title" class="m-0 inline-flex items-center gap-2 text-emphasis font-semibold"><Lock class="size-4" aria-hidden="true" />Booking details</h2>
		<p class="m-0 text-small text-muted">Only the people who answer {panel.name}'s bookings and Local Network staff see these. Your fee levels stay public; what each costs doesn't.</p>
	</div>

	{#if panel.editable}
		<form
			method="POST"
			{action}
			class="flex flex-col gap-5"
			use:enhance={() => {
				saving = true;

				return async ({ update }) => {
					await update({ reset: false });
					saving = false;
				};
			}}
		>
			<div class="grid gap-4 sm:grid-cols-2">
				<div class="flex flex-col gap-1.5">
					<label class="label" for="{id}-email">Booking email</label>
					<input id="{id}-email" class="input" type="email" name="bookingEmail" maxlength="320" autocomplete="email" value={value('bookingEmail')} />
				</div>
				<div class="flex flex-col gap-1.5">
					<label class="label" for="{id}-phone">Phone</label>
					<input id="{id}-phone" class="input" type="tel" name="bookingPhone" maxlength="64" autocomplete="tel" value={value('bookingPhone')} />
				</div>
			</div>

			{#if panel.fees.length}
				<fieldset class="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
					<legend class="label mb-1.5">What each fee level costs</legend>
					{#each panel.fees as fee, index (index)}
						<div class="grid grid-cols-[5rem_1fr_1fr] items-end gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_8rem_8rem]">
							<p class="col-span-3 m-0 text-small font-medium sm:col-span-1 sm:pb-2.5">{feeName(fee)}</p>
							<div class="flex flex-col gap-1">
								<label class="text-caption text-fg-subtle" for="{id}-currency-{index}">Currency</label>
								<input id="{id}-currency-{index}" class="input uppercase" name="feeCurrency" maxlength="3" placeholder="EUR" value={fee.currency} />
							</div>
							<div class="flex flex-col gap-1">
								<label class="text-caption text-fg-subtle" for="{id}-min-{index}">From</label>
								<input id="{id}-min-{index}" class="input" name="feeMin" inputmode="numeric" pattern="[0-9]*" value={fee.min} />
							</div>
							<div class="flex flex-col gap-1">
								<label class="text-caption text-fg-subtle" for="{id}-max-{index}">To</label>
								<input id="{id}-max-{index}" class="input" name="feeMax" inputmode="numeric" pattern="[0-9]*" value={fee.max} />
							</div>
						</div>
					{/each}
				</fieldset>
			{:else}
				<p class="m-0 text-small text-muted">Add fee levels to the page to note what each costs here.</p>
			{/if}

			{#each [['rateNotes', 'Rates', 1000], ['techRider', 'Tech rider', 2000], ['hospitality', 'Hospitality', 1000]] as const as [name, label, max] (name)}
				<div class="flex flex-col gap-1.5">
					<label class="label" for="{id}-{name}">{label}</label>
					<textarea id="{id}-{name}" class="input py-2.5" {name} maxlength={max} rows="3">{value(name)}</textarea>
				</div>
			{/each}

			<FormMessage {form} />
			<p class="m-0 flex flex-wrap items-center gap-3">
				<button class="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save booking details'}</button>
				{#if panel.updatedAt}<span class="text-caption text-fg-subtle">Saved {formatDate(panel.updatedAt)}</span>{/if}
			</p>
		</form>
	{:else}
		<p role="status" class="notice notice-info m-0">You're reading these as staff. {panel.name}'s people see that you did.</p>
		<dl class="m-0 grid gap-4 text-small sm:grid-cols-2">
			<div><dt class="eyebrow text-fg-subtle">Booking email</dt><dd class="m-0 mt-1 break-all">{details.bookingEmail ?? 'None'}</dd></div>
			<div><dt class="eyebrow text-fg-subtle">Phone</dt><dd class="m-0 mt-1">{details.bookingPhone ?? 'None'}</dd></div>
			{#each details.fees ?? [] as fee, index (index)}
				<div><dt class="eyebrow text-fg-subtle">{feeName(fee)}</dt><dd class="m-0 mt-1">{fee.currency} {[fee.minAmount, fee.maxAmount].filter((amount) => amount !== undefined).join('–')}</dd></div>
			{/each}
			{#each [['Rates', details.rateNotes], ['Tech rider', details.techRider], ['Hospitality', details.hospitality]] as [label, text] (label)}
				{#if text}<div class="sm:col-span-2"><dt class="eyebrow text-fg-subtle">{label}</dt><dd class="m-0 mt-1 whitespace-pre-line">{text}</dd></div>{/if}
			{/each}
		</dl>
	{/if}

	<StaffReads reads={panel.receipts} empty="No staff have read these." class="border-t border-line pt-4" />
</section>
