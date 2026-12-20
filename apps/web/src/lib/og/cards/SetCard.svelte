<script module lang="ts">
	import type { CardColors } from '#lib/types.ts';
	import { INK, rng } from '#lib/cover/render.ts';
	import { type Backdrop, COLS, lookOf, type Paint, ramp, ROWS } from '../pixels.ts';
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
		/** Its owner's card colors, or null for the ones its name gives (lookOf). */
		colors?: CardColors | null;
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

	/**
	 * A set's backdrop: its tracks in order as a stripe each across the card's right, hanging from the top as long as
	 * the night's energy, which builds to a peak two thirds in and drops off, with a little of each track's own. Named
	 * tracks are in light ink, the rest in the title's two colors. It fades toward the words on the left and the foot. In
	 * its loop it's a level meter: each stripe bounces under its own energy, once or twice a loop from a moment of its own.
	 */
	function backdrop(title: string, own: CardColors | null, count: number, named: number[]): Backdrop {
		const { seed, ground, colors } = lookOf(title, own);
		const random = rng(seed);
		const [from, room] = [Math.round(COLS * 0.42), Math.round(COLS * 0.58)];
		const shown = Math.max(1, Math.min(count, Math.floor(room / 2)));

		const stripes = Array.from({ length: shown }, (_, i) => {
			const t = (i + 0.5) / shown;
			const energy = 0.3 + 0.6 * Math.sin(Math.PI * Math.min(1, t / 1.3)) ** 2 + 0.25 * random();

			return { depth: Math.round(energy * ROWS * 0.6), color: named.includes(i + 1) ? INK : colors[i % 2] };
		});

		const bounces = stripes.map(() => ({ beats: random() < 0.5 ? 1 : 2, from: random() }));
		const width = Math.min(4, room / shown);
		const start = COLS - shown * width;

		/** The backdrop with each stripe hanging `depth(i)` squares. */
		const meter =
			(depth: (i: number) => number): Paint =>
			(x, y) => {
				const at = (x - start) / width;

				if (at < 0 || at % 1 > 0.7) return null;
				const i = Math.floor(at);
				const deep = depth(i);

				if (y >= deep) return null;

				return [stripes[i].color, (0.15 + 0.85 * ramp(x, from, COLS)) * (1 - ramp(y, deep * 0.4, deep))];
			};

		const loop = (t: number) =>
			meter((i) => {
				const { beats, from: phase } = bounces[i];

				return Math.round(stripes[i].depth * (0.7 + 0.3 * Math.abs(Math.sin(Math.PI * (beats * t + phase)))));
			});

		return { paint: meter((i) => stripes[i].depth), ground, loop };
	}
</script>

<script lang="ts">
	import { pluralize } from '#lib/format.ts';
	import { titleSize } from '../fit.ts';
	import { CARD, GUTTER } from '../style.ts';
	import Artwork from './Artwork.svelte';
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/** A set's link preview: who played it, its name, when and where, and its first three named tracks. */
	let { title, dj, avatar, night, place, count, tracks, colors = null }: SetCardProps = $props();

	const size = $derived(titleSize(title, { width: CARD.width - 2 * GUTTER, lines: 2, max: 72, min: 44 }));

	const look = $derived(backdrop(title, colors, count, tracks.map((track) => track.n)));

</script>

<CardFrame>
	{#snippet background()}<PixelField {...look} />{/snippet}
	<div style="display: flex; flex-direction: column; justify-content: center; flex-grow: 1;">
		<div style={`display: flex; align-items: center; align-self: flex-start; max-width: 100%;`}>
			<Artwork src={avatar} name={dj} size={56} />
			<span style={styles.dj}>{dj}</span>
		</div>
		<div style={`${styles.title} font-size: ${size}px; line-height: 1.02; align-self: flex-start; max-width: 100%;`}>{title}</div>
		<div style={`display: flex; align-items: center; margin-top: 16px; align-self: flex-start; max-width: 100%;`}>
			<span style={styles.night}>{night}</span>
			<span style={styles.where}>{[place, pluralize(count, 'track')].filter(Boolean).join(' · ')}</span>
		</div>
		{#if tracks.length}
			<div style={`${styles.tracks}`}>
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
