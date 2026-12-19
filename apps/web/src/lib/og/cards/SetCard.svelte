<script module lang="ts">
	import { clamp, HEADING, ink, MONO, TITLE } from '../style.ts';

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

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		dj: `${clamp(1)} margin-left: 18px; font-size: 30px; color: ${ink.fgSoft};`,
		title: `${clamp(2)} margin-top: 18px; ${TITLE}`,
		night: `flex-shrink: 0; ${HEADING} font-size: 36px; line-height: 1; white-space: nowrap;`,
		where: `${clamp(1)} flex-shrink: 1; margin-left: 20px; font-size: 28px; color: ${ink.fgMuted};`,
		tracks: `display: flex; flex-direction: column; margin-top: 26px; border-top: 2px solid ${ink.line};`,
		n: `width: 64px; flex-shrink: 0; font-family: ${MONO}; font-size: 24px; color: ${ink.fgSubtle};`,
		track: `${clamp(1)} flex-grow: 1; flex-shrink: 1; font-size: 28px; color: ${ink.fg};`,
		artist: `${clamp(1)} flex-shrink: 0; max-width: 380px; margin-left: 24px; font-size: 24px; color: ${ink.fgMuted};`
	};
</script>

<script lang="ts">
	import { pluralize } from '#lib/format.ts';
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER } from '../style.ts';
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
			<span style={styles.dj}>{dj}</span>
		</div>
		<div style={`${styles.title} font-size: ${size}px; line-height: 1.02;`}>{title}</div>
		<div style="display: flex; align-items: center; margin-top: 16px;">
			<span style={styles.night}>{night}</span>
			<span style={styles.where}>{[place, pluralize(count, 'track')].filter(Boolean).join(' · ')}</span>
		</div>
		{#if tracks.length}
			<div style={styles.tracks}>
				{#each tracks.slice(0, 3) as track (track.n)}
					<div style="display: flex; align-items: center; padding-top: 12px;">
						<span style={styles.n}>{track.n}</span>
						<span style={styles.track}>{track.title}</span>
						{#if track.artist}<span style={styles.artist}>{track.artist}</span>{/if}
					</div>
				{/each}
			</div>
		{/if}
	</div>
</CardFrame>
