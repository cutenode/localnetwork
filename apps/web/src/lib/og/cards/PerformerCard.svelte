<script module lang="ts">
	import type { CardBands } from './CardWaveform.svelte';

	/**
	 * What a performer's card shows. `avatar` is a data URL the server made, or null for their monogram. `tags` are a few
	 * words about them: a DJ's genres, or where to find one who hasn't claimed their page. A DJ's own card adds their
	 * next gig, its night already written out, and the waveform of their latest mix.
	 */
	export type PerformerCardProps = {
		name: string;
		kind: string;
		city: string;
		tags: string[];
		avatar: string | null;
		nextGig?: { night: string; place: string } | null;
		waveform?: CardBands | null;
	};
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, HEADING, ink, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';
	import CardWaveform from './CardWaveform.svelte';

	/**
	 * A performer's link preview: their picture, their name, what and where they are, and a few tags, then their next gig
	 * and latest mix when there are any, for which the picture and name get smaller.
	 */
	let { name, kind, city, tags, avatar, nextGig = null, waveform = null }: PerformerCardProps = $props();

	const extras = $derived(!!nextGig || !!waveform);

	const PICTURE = $derived(extras ? 264 : 360);

	const GAP = 56;

	const size = $derived(
		titleSize(name, { width: CARD.width - 2 * GUTTER - PICTURE - GAP, lines: 2, max: extras ? 64 : 88, min: 44 })
	);
</script>

<CardFrame>
	<div style="display: flex; align-items: center; flex-grow: 1;">
		<Artwork src={avatar} {name} size={PICTURE} />
		<div style={`display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: ${GAP}px;`}>
			<div style={`display: flex; font-size: 30px; color: ${ink.fgMuted};`}>{[kind, city].filter(Boolean).join(' · ')}</div>
			<div style={`${clamp(2)} margin-top: 12px; ${TITLE} font-size: ${size}px; line-height: 1.02;`}>{name}</div>
			{#if tags.length}
				<div style="display: flex; flex-wrap: wrap; margin-top: 28px;">
					{#each tags.slice(0, extras ? 3 : 4) as tag (tag)}
						<span style={`margin: 0 10px 10px 0; padding: 6px 16px; border: 2px solid ${ink.lineStrong}; border-radius: 9999px; font-size: 22px; color: ${ink.fgSoft};`}>{tag}</span>
					{/each}
				</div>
			{/if}
		</div>
	</div>
	{#if nextGig}
		<div style="display: flex; align-items: center; margin-top: 24px;">
			<span style={`flex-shrink: 0; font-size: 22px; color: ${ink.fgMuted}; text-transform: uppercase; letter-spacing: 0.08em; white-space: nowrap;`}>Next gig</span>
			<span style={`flex-shrink: 0; margin-left: 20px; ${HEADING} font-size: 40px; line-height: 1; white-space: nowrap;`}>{nextGig.night}</span>
			<span style={`${clamp(1)} flex-shrink: 1; margin-left: 20px; font-size: 28px; color: ${ink.fgSoft};`}>{nextGig.place}</span>
		</div>
	{/if}
	{#if waveform}
		<div style="display: flex; margin-top: 24px;"><CardWaveform {waveform} height={88} /></div>
	{/if}
</CardFrame>
