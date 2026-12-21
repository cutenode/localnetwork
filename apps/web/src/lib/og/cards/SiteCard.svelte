<script module lang="ts">
	import headline from '#lib/headline.json' with { type: 'json' };
	import colors from '../../../../../../packages/tokens/colors.json' with { type: 'json' };
	import { rng } from '#lib/cover/render.ts';
	import { titleSize } from '../fit.ts';
	import { lifeRun } from '../motifs/life.ts';
	import { COLS, type MovingField, type Paint, ramp, ROWS } from '../pixels.ts';
	import { CARD, GUTTER, HEADING, ink, TITLE } from '../style.ts';

	/** What the site's card shows of the directory: how many DJs it lists and in how many cities, or null without them. */
	export type SiteCardProps = { listed: { djs: number; cities: number } | null };

	/** The homepage's headline, as the server renders it. */
	const words = `${headline.verbs[0]} your ${headline.nouns[0]}.`;

	/** How many generations the backdrop's Game of Life runs: long enough for the soup to settle into gliders and blinkers. */
	const GENERATIONS = 90;

	/** How many generations its loop runs on for, one a frame, before it dithers back to the first over the rest. */
	const RUN = 36;

	/** How much of the loop the run takes. */
	const RUNNING = 0.75;

	const run = lifeRun(1981, COLS, ROWS, GENERATIONS, RUN);

	// When, through the dither back, each square goes back to its first generation.
	const random = rng(1981);

	const backAt = Float32Array.from({ length: COLS * ROWS }, () => random());

	/**
	 * The site's backdrop: a Game of Life in the mark's colors, what's alive in its light ink and what just moved trailing
	 * blue then orange, strongest along the top and right and faint under the headline. In its loop the game runs on a
	 * generation a frame, then each square dithers back to where it started.
	 */
	const loop =
		(t: number): Paint =>
		(x, y) => {
			const i = y * COLS + x;
			const back = (t - RUNNING) / (1 - RUNNING) > backAt[i];
			const age = run[back ? 0 : Math.min(RUN - 1, Math.floor((t / RUNNING) * RUN))][i];

			if (age > 8) return null;
			const u = x / COLS;
			const v = y / ROWS;
			const reach = Math.max(ramp(u, 0.45, 1) * 0.9, ramp(0.32 - v, 0, 0.32) * 0.75, ramp(v + u * 0.4, 0.95, 1.35) * 0.55);
			const strength = reach * (1 - age / 10);
			const color = age === 0 ? colors.bands.high : age < 4 ? colors.bands.low : colors.bands.mid;

			return [color, strength];
		};

	const field: MovingField = { paint: loop(0), loop };

	/**
	 * Each part's style, built once from the theme's values, since none of it changes with the props. Written into the
	 * markup, each value would be checked for null on every draw.
	 */
	const styles = {
		words: `display: flex; ${TITLE} font-size: ${titleSize(words, { width: CARD.width - 2 * GUTTER, lines: 1, max: 136, min: 72 })}px; line-height: 1;`,
		lede: `display: flex; max-width: 900px; margin-top: 28px; font-size: 36px; line-height: 1.35; color: ${ink.fgSoft};`,
		listed: `display: flex; align-self: flex-start; margin-top: 32px; padding: 10px 18px; border-radius: 6px; background-color: ${ink.fg}; color: ${ink.canvas}; ${HEADING} font-size: 32px; line-height: 1;`
	};
</script>

<script lang="ts">
	import { pluralize } from '#lib/format.ts';
	import CardFrame from './CardFrame.svelte';
	import PixelField from './PixelField.svelte';

	/**
	 * The link preview of the site's own pages: the homepage's headline, its lede, and how many DJs are listed so far, as
	 * Who it's for says, over a Game of Life in the mark's colors.
	 */
	let { listed }: SiteCardProps = $props();

	const sofar = $derived(
		listed?.djs ? `${pluralize(listed.djs, 'DJ')} in ${pluralize(listed.cities, 'city', 'cities')} so far` : null
	);
</script>

<CardFrame>
	{#snippet background()}<PixelField {...field} />{/snippet}
	<div style="display: flex; flex-direction: column; justify-content: center; flex-grow: 1;">
		<div style={`${styles.words} align-self: flex-start;`}>{words}</div>
		<div style={`${styles.lede} align-self: flex-start;`}>Promoters find DJs by sound, distance and budget. DJs keep a profile they own.</div>
		{#if sofar}<div style={`${styles.listed}`}>{sofar}</div>{/if}
	</div>
</CardFrame>
