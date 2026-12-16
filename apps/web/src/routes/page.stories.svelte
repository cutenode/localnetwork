<script module lang="ts">
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import { defineMeta } from '@storybook/sveltekit';
	import { goto } from '@storybook/sveltekit/navigation.mock';
	import { expect, userEvent } from 'storybook/test';
	import { toolCards } from '#lib/tools/index.ts';
	import type { HomeArea } from '#lib/home-events.ts';
	import { performerSummary } from '#lib/performers.ts';
	import { listedDemoPerformers } from '#lib/testing/listed-performers.ts';
	import { showOf } from '#lib/testing/shows.ts';
	import { addressOf } from '#lib/places.ts';
	import type { FollowState, PerformerLink, ShowView, SupportedTrack, Viewer } from '#lib/types.ts';
	import { flagsOff } from '#lib/testing/flags.ts';
	import { green } from '#lib/testing/light.ts';
	import Layout from './+layout.svelte';
	import Page from './+page.svelte';
	import { page } from '$app/state';

	/**
	 * The live homepage: the real `+layout.svelte` around the real `+page.svelte`, fed the seed data's DJs and the real
	 * tool cards, so it can't drift from the site. Section ideas that aren't on the site are under Proposals/Homepage.
	 * The stories named Social are the home page with the socialHome flag on.
	 */
	const { Story } = defineMeta({
		title: 'Patterns/Homepage',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/');
		}
	});

	const performers = listedDemoPerformers();

	const summaries = performers.map(performerSummary);

	const recent = performers.slice(0, 6);

	/** Counts of each value across the seed's DJs, most first, the way the directory's stats list them. */
	function tally<T>(keys: T[], id: (key: T) => string) {
		const counts = new Map<string, { key: T; count: number }>();

		for (const key of keys) counts.set(id(key), { key, count: (counts.get(id(key))?.count ?? 0) + 1 });

		return [...counts.values()].sort((a, b) => b.count - a.count);
	}

	const places = performers.flatMap(({ dj }) => {
		const city = addressOf(dj.profile.record.basics.location);

		return city?.locality ? [{ city: city.locality, country: city.country }] : [];
	});

	const cities = tally(places, (place) => `${place.city},${place.country}`).map(({ key, count }) => ({ ...key, count }));

	/** A summary as a show names its performer. */
	const linkOf = ({ uri, href, name, avatarUrl }: (typeof summaries)[number]): PerformerLink => ({
		uri,
		kind: 'dj',
		href,
		name,
		avatarUrl
	});

	/** Three upcoming shows by the seed's first DJs, a night apart. */
	const shows: ShowView[] = summaries.slice(0, 3).map((summary, index) =>
		showOf(String(index + 1), linkOf(summary), {
			name: ['Tidal Hours', 'Rooftop Social', 'Basement Sessions'][index],
			startsAt: `2026-11-${13 + index}T23:00:00+01:00`,
			endsAt: `2026-11-${14 + index}T05:00:00+01:00`,
			venue: ['Halle Nord', 'Klunkerkranich', 'Arches Yard'][index],
			location: { city: summary.place?.split(', ')[0] ?? 'Berlin', country: summary.place?.split(', ')[1] ?? 'DE' },
			tickets: undefined
		})
	);

	/** The month's most played tracks, as the charts count them. */
	const tracks: SupportedTrack[] = [
		['Night Bus', 'Ferrule', 9],
		['Halogen', 'Two Rooms', 7],
		['Static Bloom', 'Kestrel Unit', 6],
		['Signal Path', 'Mira Okonkwo', 4],
		['A Very Long Track Title That Has To Truncate Somewhere', 'An Artist With A Long Name', 1]
	].map(([title, artist, supports], index) => ({ key: String(index), title: String(title), artist: String(artist), artists: [], supports: Number(supports) }));

	const directory = {
		shows: Promise.resolve(shows),
		tracks: Promise.resolve(tracks),
		recent,
		stats: { listed: performers.length, cities: cities.length },
		genres: tally(
			summaries.flatMap((summary) => summary.genres),
			(genre) => genre
		)
			.slice(0, 14)
			.map(({ key, count }) => ({ value: key, count })),
		cities: cities.slice(0, 8)
	};

	const empty = { shows: Promise.resolve([]), tracks: Promise.resolve([]), recent: [], stats: { listed: 0, cities: 0 }, genres: [], cities: [] };

	const offline = { shows: Promise.resolve(null), tracks: Promise.resolve(null), recent: [], stats: null, genres: [], cities: [] };

	// Shows and charts that never arrive, for their placeholders.
	const loading = { ...directory, shows: new Promise<null>(() => {}), tracks: new Promise<null>(() => {}) };

	const member: Viewer = { did: 'did:plc:neon', handle: 'neon.test', roles: [], isAdmin: false, isStaff: false, spacesCapable: true };

	const berlin = { place: 'Berlin', lat: 52.52, lng: 13.405, radiusKm: 50 };

	const followers = (count: number): FollowState => ({ followers: count, following: false });

	const inBerlin = (show: ShowView) => show.event.location.city === 'Berlin';

	/** The seed's DJs within 50 km of Berlin (Halflight is in Potsdam). */
	const berliners = summaries.filter((summary) => /^(Berlin|Potsdam),/.test(summary.place ?? ''));

	/** Berlin with the seed's shows there and its DJs, the way the home page gets an area. */
	const area: HomeArea = {
		place: berlin,
		shows: shows.filter(inBerlin),
		djs: berliners.map((performer, index) => ({ uri: performer.uri, performer, follow: followers([128, 42, 7][index] ?? 3), mix: null }))
	};

	/** A viewer following the first two shows' performers, whose shows are their network's. */
	const follows = (show: ShowView) => shows.slice(0, 2).some((followed) => followed.performer.uri === show.performer.uri);

	/** What's near Berlin for that viewer: neither their network's shows nor the DJs they follow. */
	const nearViewer: HomeArea = {
		...area,
		shows: shows.filter((show) => inBerlin(show) && !follows(show)),
		djs: area.djs!.filter(({ uri }) => !shows.slice(0, 2).some((show) => show.performer.uri === uri))
	};

	/** What the social home page loads. A promise that never settles is one still loading. */
	type Social = { picked: typeof berlin | null; network: Promise<ShowView[] | null> | null; area: Promise<HomeArea | null>; tracks: Promise<SupportedTrack[] | null> };

	const pending = new Promise<never>(() => {});

	const signedOut: Social = { picked: berlin, network: null, area: Promise.resolve(area), tracks: Promise.resolve(tracks) };

	const firstVisit: Social = { ...signedOut, picked: null, area: Promise.resolve(null) };

	const quiet: Social = { ...signedOut, area: Promise.resolve({ ...area, shows: [], djs: [] }) };

	const socialLoading: Social = { ...signedOut, area: pending, tracks: pending };

	const socialOffline: Social = { ...signedOut, area: Promise.resolve({ ...area, shows: null, djs: null }), tracks: Promise.resolve(null) };

	const network: Social = { picked: null, network: Promise.resolve(shows.filter(follows)), area: Promise.resolve(nearViewer), tracks: Promise.resolve(tracks) };

	const noFollows: Social = { ...network, network: Promise.resolve([]), area: Promise.resolve(area) };

	const noHomeCity: Social = { ...network, area: Promise.resolve(null) };

	const networkLoading: Social = { ...network, network: pending, area: pending, tracks: pending };
</script>

{#snippet home(viewer: Viewer | null, data: typeof directory | typeof empty | typeof offline | typeof loading)}
	{@const layout = { viewer, pendingRequests: 0, meta: PAGE_META, reportsToUserinput: viewer !== null }}
	<Layout data={layout} params={{}}>
		<Page data={{ ...layout, social: false, geocoder: false, tools: toolCards(), ...data }} params={{}} form={null} />
	</Layout>
{/snippet}

<!-- `modes` is a page with the lightMode flag on, so the header has its colour mode switch, drawn in Green. -->
{#snippet social(viewer: Viewer | null, data: Social, modes = false)}
	{@const layout = { viewer, pendingRequests: 0, meta: PAGE_META, reportsToUserinput: viewer !== null, ...(modes && { flags: { ...flagsOff, lightMode: true }, colorScheme: 'green' as const }) }}
	<Layout data={layout} params={{}}>
		<Page data={{ ...layout, social: true, geocoder: false, ...data }} params={{}} form={null} />
	</Layout>
{/snippet}

<!-- The header's keys go where its links do. -->
<Story
	name="Full page"
	asChild
	play={async () => {
		await userEvent.keyboard('w');
		await expect(goto).toHaveBeenCalledWith('/shows');
	}}
>
	{@render home(null, directory)}
</Story>

<Story name="Full page on a phone" asChild globals={phone}>{@render home(null, directory)}</Story>

<Story name="Shows and charts loading" asChild>{@render home(null, loading)}</Story>

<Story name="Signed in" asChild>{@render home(member, directory)}</Story>

<!-- A new directory, before anyone is listed: the browse section is left out. -->
<Story name="Empty directory" asChild>{@render home(null, empty)}</Story>

<!-- The directory isn't answering. Search and listing still work, so the rest of the page stays. -->
<Story name="Directory offline" asChild>{@render home(null, offline)}</Story>

<Story name="Directory offline on a phone" asChild globals={phone}>{@render home(null, offline)}</Story>

<Story name="Social, signed out" asChild>{@render social(null, signedOut)}</Story>

<Story name="Social, signed out on a phone" asChild globals={phone}>{@render social(null, signedOut)}</Story>

<!-- Nobody has picked a place yet: the hero asks for one. -->
<Story name="Social, first visit" asChild>{@render social(null, firstVisit)}</Story>

<!-- A place with nothing announced and no DJs: those sections are left out. -->
<Story name="Social, nothing near" asChild>{@render social(null, quiet)}</Story>

<Story name="Social, loading" asChild>{@render social(null, socialLoading)}</Story>

<Story name="Social, directory offline" asChild>{@render social(null, socialOffline)}</Story>

<Story name="Social, signed in" asChild>{@render social(member, network)}</Story>

<Story name="Social, signed in, in Green" asChild beforeEach={green}>{@render social(member, network, true)}</Story>

<Story name="Social, signed in, in Green on a phone" asChild globals={phone} beforeEach={green}>{@render social(member, network, true)}</Story>

<Story name="Social, signed in on a phone" asChild globals={phone}>{@render social(member, network)}</Story>

<Story name="Social, signed in, following nobody" asChild>{@render social(member, noFollows)}</Story>

<Story name="Social, signed in, no home city" asChild>{@render social(member, noHomeCity)}</Story>

<Story name="Social, signed in, loading" asChild>{@render social(member, networkLoading)}</Story>
