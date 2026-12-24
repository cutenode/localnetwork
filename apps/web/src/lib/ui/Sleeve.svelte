<script lang="ts">
	import type { Snippet } from 'svelte';
	import Cover from '#lib/cover/Cover.svelte';
	import { type CoverSpec, groundOf, INK } from '#lib/cover/render.ts';
	import { SITE_NAME } from '#lib/meta.ts';
	import { colors } from '#lib/mix/report.ts';
	import { madeUpBands } from '#lib/mix/wave.ts';
	import Mark from './Mark.svelte';
	import Waveform from './Waveform.svelte';

	/**
	 * A form in a record sleeve, as sign-in and sign-up have it: a generated `cover` with a `headline` and a made-up mix
	 * on it, beside the form (on a narrower screen, above it). The cover is art, so screen readers pass over it. It lights
	 * up as the page opens and leans toward the pointer. Beside the form it also carries the site's mark and name, as a
	 * level meter for the form: its bars kick at each keystroke and keep playing once the form is sent, until the next
	 * page takes over. Above the form they'd repeat the header right over them, so they go. The headline gets whether
	 * someone is in the form, to hold still while they are. Under reduced motion all of it holds still.
	 */
	let {
		cover = { style: 'glow', seed: 14, colors: ['aqua', 'purple'] },
		headline,
		children
	}: { cover?: CoverSpec; headline: Snippet<[typing: boolean]>; children: Snippet } = $props();

	const bands = madeUpBands(600);

	// The cover's own ground, behind it while it lights up and under the type at its foot, so the type reads on any cover.
	const ground = $derived(groundOf(cover));

	const scrim = $derived(`linear-gradient(to top right, color-mix(in srgb, ${ground} 70%, transparent), transparent 50%)`);

	// A cover is dark in every mode, so the mark on it keeps Dark's band colors, as the mix under it does.
	const darkBands = `--color-band-low: ${colors.bands.low}; --color-band-mid: ${colors.bands.mid}; --color-band-high: ${colors.bands.high}`;

	let typing = $state(false);

	let sent = $state(false);

	/** Each of the mark's bars dips and comes back, a little out of step, like a meter taking a hit. */
	function kick(sleeve: HTMLElement) {
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

		sleeve.querySelectorAll('.mark rect').forEach((bar, i) =>
			bar.animate([{ transform: 'none' }, { transform: `scaleY(${0.3 + Math.random() * 0.4})` }, { transform: 'none' }], {
				duration: 260,
				delay: i * 30,
				easing: 'cubic-bezier(0.42, 0, 0.58, 1)'
			})
		);
	}
</script>

<!-- Back from the next page, the browser can show this one as it was left, still sending. -->
<svelte:window onpageshow={(event) => event.persisted && (sent = false)} />

<div
	class="grid overflow-hidden rounded-2xl border border-line bg-card lg:grid-cols-[1fr_28rem]"
	oninput={(event) => kick(event.currentTarget)}
	onsubmit={() => (sent = true)}
	onfocusin={() => (typing = true)}
	onfocusout={() => (typing = false)}
>
	<!-- The cover and its scrim come first, so the type, positioned after them, draws over them. The headline takes the
	     homepage hero's display size. -->
	<div aria-hidden="true" class={['art relative flex flex-col gap-6 overflow-hidden lg:min-h-[34rem]', sent && 'sent']} style:color={INK} style:background-color={ground}>
		<Cover {cover} class="absolute inset-0 size-full" />
		<div class="pointer-events-none absolute inset-0" style:background={scrim}></div>
		<div style={darkBands} class="mark pointer-events-none relative flex items-center gap-2.5 px-5 pt-5 text-nav title-face sm:px-6 sm:pt-6 max-lg:hidden"><Mark class="h-5" />{SITE_NAME}</div>
		<div class="pointer-events-none relative mt-auto flex flex-col gap-5">
			<p class="px-5 pt-5 text-display sm:px-6 sm:pt-6">{@render headline(typing)}</p>
			<div class="wave relative overflow-hidden">
				<Waveform {bands} palette={colors.bands} class="h-10 lg:h-16" />
				<span class="head absolute inset-0 border-l-2 opacity-0"></span>
			</div>
		</div>
	</div>
	<div class="flex flex-col justify-center">
		{@render children()}
	</div>
</div>

<style>
	/* The mark's bars squash from their middles, as the header's mark would if it were a meter. */
	.mark :global(rect) {
		transform-box: fill-box;
		transform-origin: center;
	}

	@media (prefers-reduced-motion: no-preference) {
		/* The cover's light comes up out of focus and settles, and the mix loads under it, left to right, behind a head
		   that fades once it's through. */
		.art :global(canvas) {
			animation: light-up 1100ms cubic-bezier(0.16, 1, 0.3, 1) both;
		}
		.wave {
			animation: load 1200ms cubic-bezier(0.16, 1, 0.3, 1) 250ms both;
		}
		.head {
			animation: head 1200ms cubic-bezier(0.16, 1, 0.3, 1) 250ms both;
		}
		/* Sent, the mark plays like a meter (theme.css's `level`) and a head runs along the mix until the host's page
		   opens. Only this sleeve's mark and head are in it, so they needn't be scoped again. */
		.sent :global(.mark rect) {
			animation: level 260ms cubic-bezier(0.42, 0, 0.58, 1) infinite alternate;
		}
		.sent :global(.mark rect:nth-child(even)) {
			animation-delay: 130ms;
		}
		.sent :global(.head) {
			animation: head 1600ms linear infinite;
		}
	}

	@keyframes light-up {
		from {
			opacity: 0;
			scale: 1.12;
			filter: blur(16px);
		}
	}

	@keyframes load {
		from {
			clip-path: inset(0 100% 0 0);
		}
	}

	@keyframes head {
		from,
		90% {
			opacity: 1;
		}
		to {
			translate: 100%;
			opacity: 0;
		}
	}
</style>
