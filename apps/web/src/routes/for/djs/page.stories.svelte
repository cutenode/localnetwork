<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { slimCapture } from '#lib/components/tools/sources.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import { findTool } from '#lib/tools/index.ts';
	import { listedDemoDj } from '#lib/testing/listed-performers.ts';
	import { djLink, showOf } from '#lib/testing/shows.ts';
	import type { ShowView, SupportedTrack } from '#lib/types.ts';
	import Layout from '../../+layout.svelte';
	import ForLayout from '../+layout.svelte';
	import type { PageData } from './$types';
	import Page from './+page.svelte';
	import { page } from '$app/state';

	/** The DJs' landing page in the real layout, fed the seed data and locallibrary's real captures. */
	const { Story } = defineMeta({
		title: 'Patterns/For DJs',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/for/djs');
			page.route = { id: '/for/djs' };
		}
	});

	/** Pirate Signal, the seed's first DJ, with three shows a night apart. */
	const example = listedDemoDj(0);

	const shows: ShowView[] = ['Tidal Hours', 'Rooftop Social', 'Basement Sessions'].map((name, index) =>
		showOf(String(index + 1), djLink(example.dj.profile.did, 'pirate.test', example.dj.profile.record.basics.name), {
			name,
			startsAt: `2026-11-${13 + index}T23:00:00+01:00`,
			endsAt: `2026-11-${14 + index}T05:00:00+01:00`,
			venue: ['Halle Nord', 'Klunkerkranich', 'Arches Yard'][index],
			tickets: undefined
		})
	);

	const tracks: SupportedTrack[] = [
		['Night Bus', 'Ferrule', 9],
		['Halogen', 'Two Rooms', 7],
		['Static Bloom', 'Kestrel Unit', 6],
		['Signal Path', 'Mira Okonkwo', 4],
		['A Very Long Track Title That Has To Truncate Somewhere', 'An Artist With A Long Name', 1]
	].map(([title, artist, supports], index) => ({ key: String(index), title: String(title), artist: String(artist), artists: [], supports: Number(supports) }));

	const captures = (findTool('locallibrary')?.cues ?? []).filter((cue) => ['Sync', 'Tracklist'].includes(cue.name)).map((cue) => ({ line: cue.line, capture: slimCapture(cue.capture) }));

	type State = Pick<PageData, 'directory' | 'shows' | 'tracks'>;

	const live: State = { directory: Promise.resolve({ example, djs: 12, cities: 10 }), shows: Promise.resolve(shows), tracks: Promise.resolve(tracks) };

	const loading = new Promise<never>(() => {});
</script>

{#snippet landing(state: State)}
	{@const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META }}
	<Layout data={layout} params={{}}>
		<ForLayout data={layout} params={{}}><Page data={{ ...layout, captures, ...state }} params={{}} form={null} /></ForLayout>
	</Layout>
{/snippet}

<Story name="Full page" asChild>{@render landing(live)}</Story>

<Story name="Full page on a phone" asChild globals={phone}>{@render landing(live)}</Story>

<!-- The listing, the charts and the shows each hold their room until the directory answers. -->
<Story name="Loading" asChild>{@render landing({ directory: loading, shows: loading, tracks: loading })}</Story>

<Story name="Empty directory" asChild>{@render landing({ directory: Promise.resolve({ example: null, djs: 0, cities: 0 }), shows: Promise.resolve([]), tracks: Promise.resolve([]) })}</Story>

<Story name="Directory offline" asChild>{@render landing({ directory: Promise.resolve(null), shows: Promise.resolve(null), tracks: Promise.resolve(null) })}</Story>

<Story name="Directory offline on a phone" asChild globals={phone}>{@render landing({ directory: Promise.resolve(null), shows: Promise.resolve(null), tracks: Promise.resolve(null) })}</Story>
