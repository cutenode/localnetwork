<script module lang="ts">
	/**
	 * What a set's card shows: its name, its DJ and their picture (a data URL the server made, or null for their
	 * monogram), its night already written out, where it was, how many tracks it has, and the first few named ones with
	 * their place in it.
	 */
	export type SetCardProps = {
		title: string;
		dj: string;
		avatar: string | null;
		night: string;
		place: string | null;
		count: number;
		tracks: { n: number; title: string; artist: string }[];
	};
</script>

<script lang="ts">
	import { pluralize } from '#lib/format.ts';
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, HEADING, ink, MONO, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';

	/** A set's link preview: who played it, its name, when and where, and its first three named tracks. */
	let { title, dj, avatar, night, place, count, tracks }: SetCardProps = $props();

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER, lines: 2, max: 72, min: 44 }));
</script>

<CardFrame>
	<div style="display: flex; flex-direction: column; justify-content: center; flex-grow: 1;">
		<div style="display: flex; align-items: center;">
			<Artwork src={avatar} name={dj} size={56} />
			<span style="{clamp(1)} margin-left: 18px; font-size: 30px; color: {ink.fgSoft};">{dj}</span>
		</div>
		<div style="{clamp(2)} margin-top: 18px; {TITLE} font-size: {size}px; line-height: 1.02;">{title}</div>
		<div style="display: flex; align-items: center; margin-top: 16px;">
			<span style="flex-shrink: 0; {HEADING} font-size: 36px; line-height: 1; white-space: nowrap;">{night}</span>
			<span style="{clamp(1)} flex-shrink: 1; margin-left: 20px; font-size: 28px; color: {ink.fgMuted};">{[place, pluralize(count, 'track')].filter(Boolean).join(' · ')}</span>
		</div>
		{#if tracks.length}
			<div style="display: flex; flex-direction: column; margin-top: 26px; border-top: 2px solid {ink.line};">
				{#each tracks.slice(0, 3) as track (track.n)}
					<div style="display: flex; align-items: center; padding-top: 12px;">
						<span style="width: 64px; flex-shrink: 0; font-family: {MONO}; font-size: 24px; color: {ink.fgSubtle};">{track.n}</span>
						<span style="{clamp(1)} flex-grow: 1; flex-shrink: 1; font-size: 28px; color: {ink.fg};">{track.title}</span>
						{#if track.artist}<span style="{clamp(1)} flex-shrink: 0; max-width: 380px; margin-left: 24px; font-size: 24px; color: {ink.fgMuted};">{track.artist}</span>{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</CardFrame>
