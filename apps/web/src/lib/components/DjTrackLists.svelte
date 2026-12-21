<script lang="ts">
	import { type DjPicks, type DjPlaylist, type DjTrack, trackBpm, trackTitle } from '#lib/dj.ts';
	import { formatDate } from '#lib/format.ts';
	import { trackArtists } from '#lib/supports.ts';
	import ArtistLinks from './supports/ArtistLinks.svelte';

	/**
	 * A DJ's Picks and the playlists they share, as they published them: Picks in full, each playlist's tracks folded
	 * away under it. A track they chose not to name shows as Unreleased, with nothing else of it.
	 */
	let { picks, playlists }: { picks: DjPicks | null; playlists: DjPlaylist[] } = $props();

	const tracksLabel = (tracks: DjTrack[]) => `${tracks.length} ${tracks.length === 1 ? 'track' : 'tracks'}`;
</script>

{#snippet trackList(tracks: DjTrack[])}
	<ol>
		{#each tracks as track, i (i)}
			{@const artists = trackArtists(track)}
			<li class="-mx-1.5 grid grid-cols-[2rem_minmax(0,1fr)_auto_2.5rem] items-baseline gap-3 px-1.5 py-1.5 text-small">
				<span class="font-mono text-caption text-fg-subtle">{i + 1}</span>
				<span class="min-w-0"><span class="font-semibold">{trackTitle(track)}</span>{#if artists.length}{' '}<ArtistLinks {artists} />{/if}</span>
				<span class="font-mono text-caption text-muted max-sm:hidden">{trackBpm(track.bpmCentis) ?? ''}</span>
				<span class="text-center font-mono text-caption">{track.key ?? ''}</span>
			</li>
		{/each}
	</ol>
{/snippet}

<div class="flex flex-col gap-6">
	{#if picks}
		<section aria-label="Picks" class="card flex flex-col gap-2 p-4">
			<p class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
				<span class="text-emphasis">Picks</span>
				<span class="text-small text-muted">{tracksLabel(picks.tracks)} · updated {formatDate(picks.updatedAt)}</span>
			</p>
			<div class="border-t border-line pt-2">{@render trackList(picks.tracks)}</div>
		</section>
	{/if}
	{#if playlists.length}
		<section aria-label="Shared playlists" class="flex flex-col gap-2.5">
			<h3 class="section-title">Shared playlists</h3>
			<ol class="flex flex-col gap-2.5">
				{#each playlists as playlist (playlist.uri)}
					<li class="card flex flex-col gap-2 p-4">
						<p class="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
							<span class="text-emphasis">{playlist.name}</span>
							<span class="text-small text-muted">{tracksLabel(playlist.tracks)} · shared {formatDate(playlist.createdAt)}</span>
						</p>
						<details class="border-t border-line pt-2">
							<summary class="cursor-pointer text-small text-muted marker:text-fg-subtle hover:text-fg">Tracklist</summary>
							<div class="mt-2">{@render trackList(playlist.tracks)}</div>
						</details>
					</li>
				{/each}
			</ol>
		</section>
	{/if}
</div>
