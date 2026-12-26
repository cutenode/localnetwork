<script lang="ts">
	import { ExternalLink, Pause, Play } from '@lucide/svelte';
	import type { Snippet } from 'svelte';
	import { formatDate, formatShowDate } from '#lib/format.ts';
	import { mixPlatform } from '#lib/mix/links.ts';
	import { clock, keyPath, summarize, type MixReport } from '#lib/mix/report.ts';
	import { linkSources, type PlayerSource, preferred } from '#lib/mix/source.ts';
	import Button from '@localnetwork/ui/Button.svelte';
	import Card from '@localnetwork/ui/Card.svelte';
	import Monogram from '@localnetwork/ui/Monogram.svelte';
	import { webHref } from '#lib/web-url.ts';
	import KeyWheel from './KeyWheel.svelte';
	import MixTimeline from './MixTimeline.svelte';
	import MixTracklist from './MixTracklist.svelte';
	import SetPlayer from './SetPlayer.svelte';
	import TempoChart from './TempoChart.svelte';

	/**
	 * A mix report as a page: the header, then the timeline, tracklist, key moves and tempo, which
	 * share the selected track. `performer` replaces the export's artist name (a link back to the
	 * profile), `listen` is the mix's link, and `details` adds lines under the summary, like the set
	 * it was recorded at. `source` is where the recording plays, which the server picks from the
	 * linked set's recording and the link; without it, the link plays where it can. While it plays,
	 * the tracklist marks the track playing, and picking a track plays from it.
	 */
	let {
		report,
		title,
		titleField,
		performer,
		listen,
		actions,
		details,
		source
	}: {
		report: MixReport;
		title?: string;
		/** The title's field in place of its text, while its page edits it. */
		titleField?: Snippet;
		performer?: Snippet;
		listen?: string;
		actions?: Snippet;
		details?: Snippet;
		source?: Promise<PlayerSource | null>;
	} = $props();

	const heading = $derived(title ?? report.mix.title);

	const s = $derived(summarize(report));

	const keys = $derived(keyPath(report));

	// The link comes from the performer's record, which anyone can write, so only a web address shows.
	const link = $derived(webHref(listen));

	/** What the link alone plays, when the server didn't say. */
	const fromLink = $derived(preferred(linkSources(link ? [{ uri: link }] : [])));

	const playable = $derived(source ?? Promise.resolve(fromLink));

	const tracks = $derived(report.plays.map((play) => ({ title: play.track.title, artist: play.track.artist, startSeconds: play.start })));

	const byline = $derived(
		[report.mix.date && (formatShowDate(report.mix.date) || report.mix.date), report.mix.recorder && `Recorded on ${report.mix.recorder}`, report.mix.genre].filter(Boolean).join(' · ')
	);

	const facts = $derived(
		[
			clock(report.mix.durationSecs),
			s.tempo && (s.tempo.steady ? `${s.tempo.median.toFixed(0)} BPM` : `${s.tempo.low.toFixed(0)}–${s.tempo.high.toFixed(0)} BPM`),
			keys.length && (keys.length > 4 ? `${keys[0]} → … → ${keys.at(-1)}` : keys.join(' → '))
		].filter(Boolean)
	);

	const stats = $derived([
		{ label: 'Tracks identified', value: String(s.tracks), sub: s.tracks ? `${s.confident} with high confidence` : 'none found' },
		{ label: 'Of the mix identified', value: `${s.coverage}%`, sub: s.gaps ? `${s.gaps} stretch${s.gaps > 1 ? 'es' : ''} not in the library` : 'nothing missing' },
		{ label: 'Harmonic transitions', value: s.harmonic.known ? `${s.harmonic.good} of ${s.harmonic.known}` : '?', sub: s.harmonic.known ? 'by the keys as played' : 'keys unknown' }
	]);

	let selected = $state<number | null>(null);

	let open = $state(false);

	let player = $state<SetPlayer>();

	let current = $state(-1);

	// Picking a track in the timeline, the tracklist, the key wheel or the tempo chart plays from it.
	$effect(() => {
		if (selected !== null) player?.seek(report.plays[selected].start);
	});
</script>

<!-- Browsers leave background fills off paper unless asked, and the lanes, phrases, cue pads and pills are color. -->
<article class="flex flex-col gap-6 sm:gap-8 [print-color-adjust:exact]">
	<header class="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
		<div class="flex min-w-0 flex-[1_1_30rem] items-end gap-5">
			{#if report.mix.cover}<img src={report.mix.cover} alt="" class="size-24 shrink-0 rounded-xl bg-well object-cover sm:size-32" />{/if}
			<div class="flex min-w-0 flex-col gap-3">
				{#if performer}
					{@render performer()}
				{:else if report.mix.artist}
					<p class="flex items-center gap-2.5 font-semibold"><Monogram name={report.mix.artist} size="sm" />{report.mix.artist}</p>
				{/if}
				<h1 class="text-title break-words">{#if titleField}{@render titleField()}{:else}{heading}{/if}</h1>
				<div class="flex flex-col gap-1">
					{#if byline}<p class="text-muted">{byline}</p>{/if}
					<p class="flex flex-wrap gap-x-4 font-mono text-label text-fg-soft">{#each facts as fact (fact)}<span>{fact}</span>{/each}</p>
					{@render details?.()}
				</div>
			</div>
		</div>
		{#if link || source || actions}
			<div class="flex flex-col gap-3 max-sm:w-full sm:flex-row sm:flex-wrap">
				{#snippet play()}
					<Button aria-expanded={open} aria-controls="mix-player" onclick={() => (open = !open)}>
						{#if open}<Pause class="size-4" />Close player{:else}<Play class="size-4" />Play{/if}
					</Button>
				{/snippet}
				<!-- Shown while the server looks, and kept unless it finds nothing to play. -->
				{#await playable}{@render play()}{:then found}{#if found}{@render play()}{/if}{/await}
				{#if link}
					<Button variant={fromLink || source ? 'secondary' : 'primary'} href={link} rel="noopener noreferrer nofollow" target="_blank">{fromLink ? 'Open' : 'Listen'} on {mixPlatform(link)}<ExternalLink class="size-4" /></Button>
				{/if}
				{@render actions?.()}
			</div>
		{/if}
	</header>

	{#if open}<SetPlayer bind:this={player} bind:current id="mix-player" load={() => playable} title={heading} artist={report.mix.artist} {tracks} />{/if}

	<Card padding="none" radius="2xl" class="overflow-hidden">
		<dl class="grid grid-cols-3 gap-px border-b border-line bg-line">
			{#each stats as stat (stat.label)}
				<div class="flex flex-col bg-card px-3 py-3.5 sm:px-6 sm:py-4.5">
					<dt class="text-caption text-muted sm:text-label">{stat.label}</dt>
					<dd class="font-mono text-emphasis sm:text-heading sm:font-mono">{stat.value}</dd>
					<dd class="text-caption text-fg-subtle max-sm:hidden">{stat.sub}</dd>
				</div>
			{/each}
		</dl>

		<section aria-labelledby="mix-timeline" class="flex flex-col gap-3 p-4 sm:p-6">
			<h2 id="mix-timeline" class="section-title">Timeline</h2>
			<MixTimeline {report} bind:selected />
		</section>

		<div class="flex flex-wrap border-t border-line">
			<section aria-labelledby="mix-tracklist" class="min-w-0 flex-[2_1_36rem] border-line px-4 py-5 sm:border-r sm:px-6">
				<h2 id="mix-tracklist" class="section-title mb-2.5">Tracklist</h2>
				{#if report.plays.length || report.unidentified.length}
					<MixTracklist {report} bind:selected playing={open ? current : -1} />
				{:else}
					<p class="text-muted">No tracks from the library were found in this mix.</p>
				{/if}
			</section>
			<div class="flex min-w-0 flex-[1_1_18rem] flex-col">
				<section aria-labelledby="mix-keys" class="border-line px-4 py-5 max-sm:border-t sm:px-6">
					<h2 id="mix-keys" class="section-title mb-2.5">Key moves</h2>
					<KeyWheel {report} bind:selected />
				</section>
				<section aria-labelledby="mix-tempo" class="border-t border-line px-4 py-5 sm:px-6">
					<h2 id="mix-tempo" class="section-title mb-2.5">Tempo</h2>
					<TempoChart {report} bind:selected />
				</section>
			</div>
		</div>
	</Card>

	<p class="text-label text-fg-subtle">
		Found by {report.generator.name}
		{report.generator.version}, searching ±{Math.round(report.tempoRange * 100)}% tempo. Analysed {formatDate(report.analysedAt)}.
	</p>
</article>
