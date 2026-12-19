<script module lang="ts">
	import { automaton } from '../motifs/automaton.ts';
	import { type Backdrop, COLS, lookOf, type Paint, ramp, ROWS } from '../pixels.ts';

	/** What an artist's card shows: how many DJs played them, and their most played tracks with each one's supports. */
	export type ArtistCardProps = { name: string; djCount: number; tracks: { title: string; supports: number }[] };

	/** The elementary automata an artist's backdrop picks from by name: each grows from a few seeds into lace. */
	const RULES = [30, 90, 45, 105, 150, 22];

	/** How many rows the pulse down an artist's automaton lights behind its head. */
	const TRAIL = 8;

	/**
	 * An artist's backdrop: an elementary automaton grown down from one seed a DJ who played them, spread over the right
	 * of the top row, in the two colors their name picks, fading as it falls and toward the words on the left. In its loop a
	 * pulse runs down it, row by row, lighting what's alive as it passes.
	 */
	function backdrop(name: string, djCount: number): Backdrop {
		const { seed, ground, colors } = lookOf(name);
		const seeds = Array.from({ length: Math.min(djCount, 24) }, (_, i) => COLS - 6 - ((seed >> i % 8) + i * 17) % 60);
		const cells = automaton(RULES[seed % RULES.length], seeds, COLS, ROWS);

		const loop =
			(t: number): Paint =>
			(x, y) => {
				if (!cells[y * COLS + x]) return null;
				const behind = t * (ROWS + 2 * TRAIL) - TRAIL - y;
				const pulse = behind >= 0 && behind < TRAIL ? 1 - behind / TRAIL : 0;
				const strength = (1 - ramp(y, 4, ROWS * 0.8)) * (0.1 + 0.9 * ramp(x, COLS * 0.4, COLS));
				const deeper = ((x * 5 + y * 3) % 8) / 8 < ramp(y, 6, ROWS * 0.6);

				return [deeper ? colors[1] : colors[0], strength + (1 - strength) * 0.7 * pulse];
			};

		return { paint: loop(0), ground, loop };
	}
</script>

<script lang="ts">
	import { pluralize } from '#lib/format.ts';
	import { titleSize } from '../fit.ts';
	import { CARD, clamp, GUTTER, ink, MONO, TITLE } from '../style.ts';
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/**
	 * An artist's link preview: their name, how many of the site's DJs played them, and their top three tracks, over an
	 * automaton grown from one seed a DJ.
	 */
	let { name, djCount, tracks }: ArtistCardProps = $props();

	const size = $derived(titleSize(name, { width: CARD.width - 2 * GUTTER, lines: 2, max: 100, min: 52 }));

	const look = $derived(backdrop(name, djCount));

</script>

<CardFrame>
	{#snippet background()}<PixelField {...look} />{/snippet}
	<div style="display: flex; flex-direction: column; justify-content: center; flex-grow: 1;">
		<div style={`display: flex; font-size: 24px; color: ${ink.fgMuted}; text-transform: uppercase; letter-spacing: 0.08em; align-self: flex-start; max-width: 100%;`}>Artist</div>
		<div style={`${clamp(2)} margin-top: 14px; ${TITLE} font-size: ${size}px; line-height: 1.02; align-self: flex-start; max-width: 100%;`}>{name}</div>
		<div style={`display: flex; margin-top: 18px; font-size: 32px; color: ${ink.fgSoft}; align-self: flex-start; max-width: 100%;`}>Played by {pluralize(djCount, 'DJ')} on Local Network</div>
		{#if tracks.length}
			<div style={`display: flex; flex-direction: column; margin-top: 30px; border-top: 2px solid ${ink.line};`}>
				{#each tracks.slice(0, 3) as track, index (index)}
					<div style="display: flex; align-items: center; padding-top: 14px;">
						<span style={`width: 44px; flex-shrink: 0; font-family: ${MONO}; font-size: 24px; color: ${ink.fgSubtle};`}>{index + 1}</span>
						<span style={`${clamp(1)} flex-grow: 1; flex-shrink: 1; font-size: 28px; color: ${ink.fg};`}>{track.title}</span>
						<span style={`flex-shrink: 0; margin-left: 24px; font-family: ${MONO}; font-size: 24px; color: ${ink.fgMuted}; white-space: nowrap;`}>{pluralize(track.supports, 'play')}</span>
					</div>
				{/each}
			</div>
		{/if}
	</div>
</CardFrame>
