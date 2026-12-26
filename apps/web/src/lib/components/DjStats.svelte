<script lang="ts">
	import { countLabel, type DjProfile } from '#lib/dj.ts';
	import { formatDate } from '#lib/format.ts';
	import Tag from '@localnetwork/ui/Tag.svelte';

	/**
	 * A DJ's stats from their locallibrary profile: how many sets, their library stats (size, era, energy, genres,
	 * artists) and the players they play on. Every block only shows when its section is on file.
	 */
	let { profile }: { profile: DjProfile } = $props();

	const percentOf = (value: number | undefined) => (value === undefined ? null : `${value}%`);

	const energy = $derived(
		profile.energy
			? [
					{ label: 'High', share: profile.energy.high, tone: 'bg-phrase-chorus' },
					{ label: 'Mid', share: profile.energy.mid, tone: 'bg-phrase-up' },
					{ label: 'Low', share: profile.energy.low, tone: 'bg-phrase-down' }
				]
			: []
	);

	const lists = $derived(
		[
			{ title: 'Genres', items: profile.genres ?? [] },
			{ title: 'Artists', items: profile.artists ?? [] }
		].filter((list) => list.items.length)
	);
</script>

<div class="flex flex-col gap-6">
	<dl class="flex flex-wrap gap-px overflow-hidden rounded-xl border border-line bg-line">
		{#if profile.sets}
			<div class="flex flex-[1_1_9rem] flex-col gap-1 bg-card p-4">
				<dt class="section-title">Sets on file</dt>
				<dd class="font-mono text-heading font-normal">{countLabel(profile.sets.total) ?? '–'}</dd>
				<dd class="text-label text-muted">{[profile.sets.since && `since ${profile.sets.since}`, profile.sets.medianTracks && `about ${profile.sets.medianTracks} tracks each`].filter(Boolean).join(', ')}</dd>
			</div>
		{/if}
		{#if profile.library}
			<div class="flex flex-[1_1_9rem] flex-col gap-1 bg-card p-4">
				<dt class="section-title">Library</dt>
				<dd class="font-mono text-heading font-normal">{countLabel(profile.library.tracks) ?? '–'}</dd>
				<dd class="text-label text-muted">tracks{#if profile.library.playlists}, in {countLabel(profile.library.playlists)} playlists{/if}</dd>
			</div>
		{/if}
		{#if profile.era?.medianYear}
			<div class="flex flex-[1_1_9rem] flex-col gap-1 bg-card p-4">
				<dt class="section-title">Era</dt>
				<dd class="font-mono text-heading font-normal">{profile.era.medianYear}</dd>
				<dd class="text-label text-muted">Half the library came out by then{#if profile.era.recent !== undefined}; {profile.era.recent}% are from the last two years{/if}</dd>
			</div>
		{/if}
		{#if profile.players?.length}
			<div class="flex flex-[1_1_9rem] flex-col gap-2 bg-card p-4">
				<dt class="section-title">Players</dt>
				<dd class="flex flex-wrap gap-1.5">{#each profile.players as player, i (i)}<Tag variant="quiet">{player.model}</Tag>{/each}</dd>
			</div>
		{/if}
	</dl>

	<!-- One column per section on file, so a missing one leaves no gap. -->
	{#if energy.length || lists.length}
		<div class="grid gap-6 sm:auto-cols-fr sm:grid-flow-col">
			{#if energy.length}
				<section aria-label="Energy" class="flex flex-col gap-3">
					<h3 class="section-title">Energy</h3>
					<div aria-hidden="true" class="flex h-2 gap-0.5 overflow-hidden rounded-full">{#each energy as part (part.label)}<span class={part.tone} style:flex-grow={part.share}></span>{/each}</div>
					<p class="flex flex-wrap gap-x-4 text-label text-muted">{#each energy as part (part.label)}<span>{part.label} {percentOf(part.share)}</span>{/each}</p>
				</section>
			{/if}
			{#each lists as list (list.title)}
				<section aria-label="{list.title} in their library" class="flex flex-col gap-2.5">
					<h3 class="section-title">{list.title}</h3>
					<ol class="flex flex-col gap-2">
						{#each list.items as item (item.name)}
							<li class="flex flex-col gap-1">
								<span class="flex justify-between gap-3 text-small"><span class="min-w-0 truncate">{item.name}</span><span class="font-mono text-label text-muted">{item.share}%</span></span>
								<span aria-hidden="true" class="h-1 overflow-hidden rounded-full bg-line"><span class="block h-full bg-fg-subtle" style:width="{item.share}%"></span></span>
							</li>
						{/each}
					</ol>
				</section>
			{/each}
		</div>
	{/if}

	<p class="text-caption text-fg-subtle">
		From <a class="link" href="/tools/locallibrary">locallibrary</a>{profile.precision === 'rounded' ? ', rounded' : ''}, updated {formatDate(profile.generatedAt)}.
	</p>
</div>
