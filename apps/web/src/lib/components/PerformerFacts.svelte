<script module lang="ts">
	import { feeLabel } from '#lib/format.ts';
	import { FORMATS, labelFor, SET_TYPES } from '#lib/taxonomy/options.ts';
	import type { PerformerSection } from '#lib/types.ts';

	/** What a promoter checks first: fee, slots, formats, set length, room sizes and travel, those on file. */
	export function performerFacts(profile: PerformerSection) {
		// One line per fee level, led by what it covers.
		const fees = (profile.fees ?? []).map((fee) => (fee.label ? `${fee.label}: ${feeLabel(fee)}` : feeLabel(fee)));

		return [
			{ term: fees.length > 1 ? 'Fees' : 'Fee', value: fees.length ? fees : null },
			{ term: 'Slots', value: profile.setTypes?.length ? profile.setTypes.map((value) => labelFor(SET_TYPES, value)).join(', ') : null },
			{ term: 'Plays on', value: profile.formats?.length ? profile.formats.map((value) => labelFor(FORMATS, value)).join(', ') : null },
			{ term: 'Set length', value: profile.setLength ? `${profile.setLength.minMinutes ?? '?'}–${profile.setLength.maxMinutes ?? '?'} minutes` : null },
			{ term: 'Rooms', value: profile.capacity ? `${profile.capacity.min ?? 0}–${profile.capacity.max ?? 'any'} people` : null },
			{
				term: 'Travel',
				value: profile.travel ? (profile.travel.international ? 'International' : profile.travel.radiusKm ? `Up to ${profile.travel.radiusKm} km` : 'Local only') : null,
				note: profile.travel?.notes
			},
			{ term: 'Playing since', value: profile.activeSince ? String(profile.activeSince) : null }
		].filter((fact) => fact.value);
	}
</script>

<script lang="ts">
	let { performer }: { performer: PerformerSection } = $props();

	const facts = $derived(performerFacts(performer));
</script>

{#if facts.length}
	<!-- A term and its value side by side, with no rules between them. -->
	<dl class="flex flex-col gap-3">
		{#each facts as fact (fact.term)}
			<div class="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-x-4 gap-y-1">
				<dt class="text-muted">{fact.term}</dt>
				{#each [fact.value].flat() as line, index (index)}<dd class="col-start-2">{line}</dd>{/each}
				{#if fact.note}<dd class="col-start-2 text-small text-muted">{fact.note}</dd>{/if}
			</div>
		{/each}
	</dl>
{/if}
