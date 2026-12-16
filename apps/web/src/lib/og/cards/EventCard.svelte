<script module lang="ts">
	import { CARD, clamp, HEADING, ink, TITLE } from '../style.ts';

	/**
	 * What an event's card shows: its name, its party, its night and place already written out, whether it's cancelled,
	 * its generated cover (a data URL the server made) with the ground it fades into, and its lineup, each with their
	 * picture (a data URL, or null for their monogram).
	 */
	export type EventCardProps = {
		name: string;
		party: string;
		night: string;
		place: string | null;
		cancelled: boolean;
		cover: { src: string; ground: string };
		lineup: { name: string; avatar: string | null }[];
	};

	/** How many of the lineup a card shows with their pictures, and how many points square each picture is. */
	export const FACES = 4;

	export const FACE_SIZE = 52;

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		cover: `position: absolute; top: 0; left: 0; width: ${CARD.width}px; height: ${CARD.height}px;`,
		fade: `display: flex; position: absolute; left: 0; bottom: 0; width: ${CARD.width}px; height: ${CARD.height * 0.8}px;`,
		night: `padding: 10px 18px; border-radius: 6px; background-color: ${ink.fg}; color: ${ink.canvas}; ${HEADING} font-size: 34px; line-height: 1; white-space: nowrap;`,
		cancelled: `margin-left: 14px; padding: 10px 18px; border-radius: 6px; background-color: ${ink.raised}; color: ${ink.fgSoft}; font-size: 28px; font-weight: 700; line-height: 1.2;`,
		party: `${clamp(1)} font-size: 28px; font-weight: 700; color: ${ink.fgSoft};`,
		name: `${clamp(2)} margin-top: 10px; ${TITLE}`,
		place: `${clamp(1)} margin-top: 14px; font-size: 28px; color: ${ink.fgSoft};`,
		performer: `${clamp(1)} margin-left: 14px; font-size: 24px; color: ${ink.fg};`,
		more: `flex-shrink: 0; font-size: 24px; color: ${ink.fgSoft};`
	};
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { GUTTER } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';

	/**
	 * An event's link preview, as its page's header draws it: its cover edge to edge, faded into the cover's ground from
	 * below, its night in the corner, its party, name and place along the foot, and the first four of its lineup with their
	 * pictures.
	 */
	let { name, party, night, place, cancelled, cover, lineup }: EventCardProps = $props();

	const shown = $derived(lineup.slice(0, lineup.length > FACES ? FACES - 1 : FACES));

	const size = $derived(titleSize(name, { width: CARD.width - 2 * GUTTER, lines: 2, max: lineup.length ? 72 : 88, min: 44 }));
</script>

<CardFrame>
	{#snippet background()}
		<img src={cover.src} alt="" width={CARD.width} height={CARD.height} style={styles.cover} />
		<div style={`${styles.fade} background-image: linear-gradient(to bottom, ${cover.ground}00, ${cover.ground}e6 55%, ${cover.ground});`}></div>
	{/snippet}
	<div style="display: flex; flex-direction: column; flex-grow: 1;">
		<div style="display: flex;">
			<span style={styles.night}>{night}</span>
			{#if cancelled}<span style={styles.cancelled}>Cancelled</span>{/if}
		</div>
		<div style="display: flex; flex-direction: column; justify-content: flex-end; flex-grow: 1;">
			<div style={styles.party}>{party}</div>
			<div style={`${styles.name} font-size: ${size}px; line-height: 1.02;${cancelled ? ' text-decoration: line-through; opacity: 0.7;' : ''}`}>{name}</div>
			{#if place}<div style={styles.place}>{place}</div>{/if}
			{#if lineup.length}
				<div style="display: flex; align-items: center; margin-top: 24px;">
					{#each shown as performer, i (i)}
						<div style="display: flex; align-items: center; flex-shrink: 1; min-width: 0; max-width: 264px; margin-right: 28px;">
							<Artwork src={performer.avatar} name={performer.name} size={FACE_SIZE} />
							<span style={styles.performer}>{performer.name}</span>
						</div>
					{/each}
					{#if lineup.length > shown.length}<span style={styles.more}>+{lineup.length - shown.length} more</span>{/if}
				</div>
			{/if}
		</div>
	</div>
</CardFrame>
