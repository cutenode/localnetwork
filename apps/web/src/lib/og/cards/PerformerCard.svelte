<script module lang="ts">
	import type { CardColors } from '#lib/types.ts';
	import { type Backdrop, COLS, lookOf, type Paint, PITCH, ramp, ROWS } from '../pixels.ts';
	import { CARD, GUTTER } from '../style.ts';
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
		/** Its owner's card colors, or null for the ones its name gives (lookOf). */
		colors?: CardColors | null;
	};

	/** How many squares apart the backdrop's wave crests are. */
	const WAVELENGTH = 5;

	/**
	 * A performer's backdrop: two decks' worth of sound, rings spreading from behind their picture and from a speaker
	 * off the card's top right, each deck in one of the name's colors. The picture's rings fade as they spread and the
	 * speaker's are strongest at the right edge, so they cross faintly under the words. `middle` is how far down the picture's
	 * middle is, in points. In its loop the rings spread out a wavelength, like sound leaving the decks.
	 */
	function backdrop(name: string, own: CardColors | null, picture: number, middle: number): Backdrop {
		const { seed, ground, colors } = lookOf(name, own);
		const [ax, ay] = [(GUTTER + picture / 2) / PITCH, middle / PITCH];
		const [bx, by] = [COLS + 8 + (seed % 20), -12 - (seed % 9)];
		const k = (2 * Math.PI) / WAVELENGTH;
		const reach = picture / 2 / PITCH;

		const loop = (t: number): Paint => (x, y) => {
			const [da, db] = [Math.hypot(x - ax, y - ay), Math.hypot(x - bx, y - by)];
			const [wa, wb] = [Math.cos(k * da - 2 * Math.PI * t), Math.cos(k * db - 2 * Math.PI * t)];
			// Quieter right of the picture, where the words are.
			const near = (1 - ramp(da, reach, reach + 24)) * (x > ax + reach + 3 ? 0.3 : 1);
			const edge = ramp(x, COLS * 0.75, COLS) * (1 - ramp(y, ROWS * 0.5, ROWS * 0.85));

			if (wa > 0.55 && near > 0.1) return [colors[0], near];

			return wb > 0.55 ? [colors[1], Math.max(0.06, edge * 0.8)] : null;
		};

		return { paint: loop(0), ground, loop };
	}
</script>

<script lang="ts">
	import { titleSize } from '../fit.ts';
	import { clamp, HEADING, ink, TITLE } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';
	import CardWaveform from './CardWaveform.svelte';
	import PixelField from './PixelField.svelte';

	/**
	 * A performer's link preview: their picture, their name, what and where they are, and a few tags, then their next gig
	 * and latest mix when there are any, for which the picture and name get smaller. Behind it all, rings of sound from
	 * behind their picture.
	 */
	let { name, kind, city, tags, avatar, nextGig = null, waveform = null, colors = null }: PerformerCardProps = $props();

	const extras = $derived(!!nextGig || !!waveform);

	const PICTURE = $derived(extras ? 264 : 360);

	const GAP = 56;

	const size = $derived(
		titleSize(name, { width: CARD.width - 2 * GUTTER - PICTURE - GAP, lines: 2, max: extras ? 64 : 88, min: 44 })
	);

	// Where the picture's middle falls: the middle of the room the next gig (64 points) and the waveform (112) leave.
	const look = $derived(backdrop(name, colors, PICTURE, (64 + 514 - (nextGig ? 64 : 0) - (waveform ? 112 : 0)) / 2));

</script>

<CardFrame>
	{#snippet background()}<PixelField {...look} />{/snippet}
	<div style="display: flex; align-items: center; flex-grow: 1;">
		<Artwork src={avatar} {name} size={PICTURE} />
		<div style={`display: flex; flex-direction: column; flex-grow: 1; flex-shrink: 1; min-width: 0; margin-left: ${GAP}px;`}>
			<div style={`display: flex; font-size: 30px; color: ${ink.fgMuted}; align-self: flex-start; max-width: 100%;`}>{[kind, city].filter(Boolean).join(' · ')}</div>
			<div style={`${clamp(2)} margin-top: 12px; ${TITLE} font-size: ${size}px; line-height: 1.02; align-self: flex-start; max-width: 100%;`}>{name}</div>
			{#if tags.length}
				<div style={`display: flex; flex-wrap: wrap; margin-top: 28px; align-self: flex-start; max-width: 100%;`}>
					{#each tags.slice(0, extras ? 3 : 4) as tag (tag)}
						<span style={`margin: 0 10px 10px 0; padding: 6px 16px; border: 2px solid ${ink.lineStrong}; border-radius: 9999px; font-size: 22px; color: ${ink.fgSoft};`}>{tag}</span>
					{/each}
				</div>
			{/if}
		</div>
	</div>
	{#if nextGig}
		<div style={`display: flex; align-items: center; margin-top: 24px; align-self: flex-start; max-width: 100%;`}>
			<span style={`flex-shrink: 0; font-size: 22px; color: ${ink.fgMuted}; text-transform: uppercase; letter-spacing: 0.08em; white-space: nowrap;`}>Next gig</span>
			<span style={`flex-shrink: 0; margin-left: 20px; ${HEADING} font-size: 40px; line-height: 1; white-space: nowrap;`}>{nextGig.night}</span>
			<span style={`${clamp(1)} flex-shrink: 1; margin-left: 20px; font-size: 28px; color: ${ink.fgSoft};`}>{nextGig.place}</span>
		</div>
	{/if}
	{#if waveform}
		<div style={`display: flex; margin-top: 24px;`}><CardWaveform {waveform} height={88} /></div>
	{/if}
</CardFrame>
