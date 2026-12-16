<script module lang="ts">
	/**
	 * What a venue's or a party's card shows: its picture (a data URL the server made: a venue's generated cover, a
	 * party's own picture, or null for its monogram), its name, what it is, where, and its next few nights, each already
	 * written out with its name and where it is or who puts it on.
	 */
	export type SpaceCardProps = {
		name: string;
		kind: string;
		place: string;
		picture: string | null;
		nights: { night: string; name: string; with: string | null }[];
	};

	/** How many points square the picture is drawn, which is smaller to make room for nights. */
	export const pictureSize = (nights: number) => (nights ? 216 : 360);
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, HEADING, ink, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';

	/**
	 * A venue's or a party's link preview: its picture, name, kind and place, then its next few nights, for which the
	 * picture and name get smaller.
	 */
	let { name, kind, place, picture, nights }: SpaceCardProps = $props();

	const PICTURE = $derived(pictureSize(nights.length));

	const GAP = 56;

	const size = $derived(
		titleSize(name, { width: CARD.width - 2 * GUTTER - PICTURE - GAP, lines: 2, max: nights.length ? 64 : 88, min: 44 })
	);
</script>

<CardFrame>
	<div style="display: flex; align-items: center; flex-grow: 1;">
		<Artwork src={picture} {name} size={PICTURE} />
		<div style="display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: {GAP}px;">
			<div style="display: flex; font-size: 30px; color: {ink.fgMuted};">{kind}</div>
			<div style="{clamp(2)} margin-top: 12px; {TITLE} font-size: {size}px; line-height: 1.02;">{name}</div>
			{#if place}<div style="{clamp(2)} margin-top: 16px; font-size: 28px; line-height: 1.3; color: {ink.fgSoft};">{place}</div>{/if}
		</div>
	</div>
	{#if nights.length}
		<div style="display: flex; flex-direction: column; margin-top: 24px; border-top: 2px solid {ink.line};">
			{#each nights as night, i (i)}
				<div style="display: flex; align-items: center; padding-top: 14px;">
					<span style="width: 250px; flex-shrink: 0; {HEADING} font-size: 30px; line-height: 1; white-space: nowrap;">{night.night}</span>
					<span style="{clamp(1)} flex-shrink: 1; font-size: 28px; color: {ink.fg};">{night.name}</span>
					{#if night.with}<span style="{clamp(1)} flex-shrink: 0; max-width: 360px; margin-left: 24px; font-size: 24px; color: {ink.fgMuted};">{night.with}</span>{/if}
				</div>
			{/each}
		</div>
	{/if}
</CardFrame>
