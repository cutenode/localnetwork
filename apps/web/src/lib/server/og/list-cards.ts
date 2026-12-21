import type { Listing } from '#lib/events.ts';
import { asShowDate, nightLabel, pluralize } from '#lib/format.ts';
import type { Component } from 'svelte';
import ArtistsCard from '#lib/og/cards/ArtistsCard.svelte';
import ChartsCard from '#lib/og/cards/ChartsCard.svelte';
import DjsCard from '#lib/og/cards/DjsCard.svelte';
import { type ListCardProps, type ListFrameProps, ROWS } from '#lib/og/cards/list.ts';
import ShowsCard from '#lib/og/cards/ShowsCard.svelte';
import { isCancelled } from '#lib/shows.ts';
import { CHART_DAYS, chartFilters } from '#lib/supports.ts';
import type { Charts, SupportedArtist } from '#lib/types.ts';
import { upcomingListings } from '../events-list';
import type { DirectoryStats } from '../happyview/client';

type Row = ListCardProps['rows'][number];

/** Each of `counts` (most first) over the first, for its row's bar. */
const shares = (counts: number[]) => counts.map((count) => count / counts[0]);

/** Up to ROWS of `items` as ranked rows, each with its count as a bar and in words. */
function ranked<T>(items: T[], count: (item: T) => number, row: (item: T) => Pick<Row, 'name' | 'note' | 'detail'>) {
	const top = items.slice(0, ROWS);
	const bars = shares(top.map(count));

	return top.map((item, i): Row => ({ lead: String(i + 1), share: bars[i], ...row(item) }));
}

/** The charts' card: the tracks played most in the last CHART_DAYS days, as the page shows unless a filter is picked. */
export const chartsCard = ({ tracks }: Pick<Charts, 'tracks'>): ListCardProps => ({
	title: 'Charts',
	summary: `The tracks Local Network DJs played most in the last ${CHART_DAYS} days`,
	lead: 'rank',
	rows: ranked(
		tracks,
		(track) => track.supports,
		(track) => ({ name: track.title, note: track.artist ?? null, detail: pluralize(track.supports, 'play') })
	),
	empty: 'Nothing played in that time yet.'
});

/** The Artists page's card: the artists whose tracks were played most, as it lists them before a search. */
export const artistsCard = (artists: SupportedArtist[]): ListCardProps => ({
	title: 'Artists',
	summary: 'Whose tracks Local Network DJs play most, and where',
	lead: 'rank',
	rows: ranked(
		artists,
		(artist) => artist.supports,
		(artist) => ({
			name: artist.name,
			note: pluralize(artist.djCount, 'DJ'),
			detail: pluralize(artist.supports, 'play')
		})
	),
	empty: 'No tracks played yet.'
});

/** Find DJs' card: how many DJs are listed, and the cities with the most, as its place filter offers them. */
export const djsCard = ({
	total,
	cityCount,
	cities
}: Pick<DirectoryStats, 'total' | 'cityCount' | 'cities'>): ListCardProps => ({
	title: 'Find DJs',
	summary: `${pluralize(total, 'DJ')} in ${pluralize(cityCount, 'city', 'cities')}, by sound, place, fee and slot`,
	lead: null,
	rows: ranked(
		cities,
		(city) => city.count,
		(city) => ({ name: city.city, note: city.country, detail: pluralize(city.count, 'DJ') })
	),
	empty: 'No DJs listed yet.'
});

/** The Shows page's card: the next nights it lists, everywhere, leaving out cancelled ones. */
export function showsCard(listings: Listing[]): ListCardProps {
	const nights = listings.map((item) =>
		'kind' in item
			? { ...item, place: [item.venue.name, item.venue.locality] }
			: { ...item.event, place: [item.event.venue, item.event.location.city] }
	);

	return {
		title: 'Shows',
		summary: 'Upcoming shows by DJs on Local Network',
		lead: 'night',
		rows: nights
			.filter((night) => !isCancelled(night))
			.slice(0, ROWS)
			.map(({ name, startsAt, place }) => ({
				lead: nightLabel(asShowDate(startsAt)),
				name,
				note: place.filter(Boolean).join(', '),
				detail: null,
				share: null
			})),
		empty: 'No shows announced yet.'
	};
}

type Services = App.Locals['app'];

/**
 * The list pages with a card, by the name in its address: each page's alt text, the card it's drawn as, and what that
 * shows, read the way the page reads it for someone signed out with no filter picked, since one card is kept for everyone.
 */
export const LIST_CARDS = {
	charts: {
		alt: `The tracks Local Network DJs played most in the last ${CHART_DAYS} days`,
		card: ChartsCard,
		props: async (app: Services) =>
			chartsCard(await app.supports.charts(chartFilters(new URLSearchParams(), new Date())))
	},
	artists: {
		alt: 'The artists whose tracks Local Network DJs play most',
		card: ArtistsCard,
		props: async (app: Services) => artistsCard(await app.supports.search(''))
	},
	djs: {
		alt: 'How many DJs are on Local Network, and the cities with the most',
		card: DjsCard,
		props: async (app: Services) => djsCard(await app.performers.stats())
	},
	shows: {
		alt: 'The next shows on Local Network',
		card: ShowsCard,
		// One card for everyone, so it lists what the page shows someone signed out, whoever asked for it first.
		props: async (app: Services) => {
			const { spacePages } = await app.flags.evaluate(null);

			return showsCard((await upcomingListings(app, { events: spacePages })).items);
		}
	}
} satisfies Record<
	string,
	{ alt: string; card: Component<ListFrameProps>; props: (app: Services) => Promise<ListCardProps> }
>;

export type ListPage = keyof typeof LIST_CARDS;

export const isListPage = (page: string): page is ListPage => Object.hasOwn(LIST_CARDS, page);
