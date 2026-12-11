<script lang="ts">
	import { DATASET_CREDITS, type VenueDataset } from '#lib/venues.ts';

	/**
	 * One dataset's credit, as its license asks: its name linked to its source, the service it came through, then its
	 * license, each linked when it has one.
	 */
	let { dataset }: { dataset: VenueDataset } = $props();

	const credit = $derived<(typeof DATASET_CREDITS)[VenueDataset]>(DATASET_CREDITS[dataset]);
</script>

{credit.before}<a class="link" href={credit.href} rel="noopener noreferrer" target="_blank">{credit.name}</a>{#if 'via' in credit}{' via '}<a class="link" href={credit.via.href} rel="noopener noreferrer" target="_blank">{credit.via.name}</a>{/if}{#if 'license' in credit}, <a class="link" href={credit.license.href} rel="noopener noreferrer" target="_blank">{credit.license.name}</a>{/if}
