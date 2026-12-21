import { sampleReport } from '#lib/mix/sample.ts';
import type { EventCardProps } from './EventCard.svelte';
import type { ListCardProps } from './list.ts';
import type { PerformerCardProps } from './PerformerCard.svelte';
import type { SetCardProps } from './SetCard.svelte';
import type { SiteCardProps } from './SiteCard.svelte';
import type { SpaceCardProps } from './SpaceCard.svelte';

/**
 * A made-up picture, `width`×`height`, in place of the JPEG the server makes from a stored one. In flat colors: a
 * gradient's shades are worked out in floating point, which Chromium rounds differently on a CPU with AVX2 (CI's) and
 * one without (an emulated one on a Mac), so a card over a gradient came out a pixel off in CI.
 */
const picture = (width: number, height: number, from: string, to: string) =>
	`data:image/svg+xml;base64,${btoa(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${from}"/><path d="M${width} 0V${height}H0z" fill="${to}"/><circle cx="${width * 0.7}" cy="${height * 0.35}" r="${height * 0.22}" fill="#ece9df" opacity="0.5"/></svg>`
	)}`;

export const avatar = picture(360, 360, '#3987e5', '#d95926');

export const photo = picture(1200, 630, '#5a5a70', '#d95926');

export const performer: PerformerCardProps = {
	name: 'Neon Tide',
	kind: 'Solo DJ',
	city: 'Berlin',
	tags: ['techno', 'electro', 'ambient', 'dub techno'],
	avatar
};

/** A name too long for two lines at any size, to show where it's cut. */
export const longName = 'The Extremely Long Named Collective of Late Night Selectors and Friends';

/** Names in each script the cards have a font for, and with emoji, as people write them. */
export const scripts = {
	emoji: 'Neon Tide 🌊🔥',
	japanese: '夜明けのサウンドシステム',
	korean: '네온 타이드',
	chinese: '霓虹潮汐',
	cyrillic: 'Неоновый Прилив',
	greek: 'Νέον Παλίρροια'
} as const;

/** A name only in a script written right to left, which gets the site's card (LOC-1549). */
export const rightToLeftName = 'نيون تايد';

export const { waveform } = sampleReport;

/** Card colors an owner picked: a pair that reads as it is, and a light one the card darkens until its words read. */
export const ownColors = { background: '#14213d', accent: '#fca311' };

export const lightColors = { background: '#f4e4c8', accent: '#f0dc28' };

/** A DJ's next gig, as their card writes it. */
export const nextGig = { night: 'Sat 14 Nov', place: 'Tidal Hours · Halle Nord, Berlin' };

/** A set as its card shows it. */
export const set: SetCardProps = {
	title: 'Closing at Halle Nord',
	dj: 'Neon Tide',
	avatar,
	night: 'Sat 12 Sept 2026',
	place: 'Halle Nord, Berlin',
	count: 31,
	tracks: [
		{ n: 1, title: 'Night Bus', artist: 'Ferrule' },
		{ n: 2, title: 'Low Tide (Dub) with a remix credit too long for one line of the card', artist: 'Mira Okonkwo' },
		{ n: 4, title: 'Signal Path', artist: 'Kiln, Ferrule and a collective of selectors' }
	]
};

/** A venue as its card shows it: its cover in place of a photo, its address and its next nights. */
export const venue: SpaceCardProps = {
	name: 'Halle Nord',
	kind: 'Venue',
	place: 'Nordufer 12, Berlin, Germany',
	picture: picture(360, 360, '#14061f', '#28c8dc'),
	nights: [
		{ night: 'Sat 14 Nov', name: 'Tidal Hours', with: 'Neon Tide crew' },
		{
			night: 'Fri 20 Nov',
			name: 'Low End Theory with a name too long for one line of the card',
			with: 'Bassline Society'
		},
		{ night: 'Sat 5 Dec', name: 'Closing Party', with: null }
	]
};

/** A party as its card shows it. */
export const party: SpaceCardProps = {
	name: 'Tidal Hours',
	kind: 'Party',
	place: 'Berlin, Germany',
	picture: avatar,
	nights: [
		{ night: 'Sat 14 Nov', name: 'Tidal Hours: Winter', with: 'Halle Nord' },
		{ night: 'Sat 12 Dec', name: 'Tidal Hours: Solstice', with: 'Tresor' }
	]
};

/** An event as its card shows it, over a flat stand-in for its generated cover. */
export const event: EventCardProps = {
	name: 'Tidal Hours: Winter',
	party: 'Tidal Hours',
	night: 'Sat 14 Nov',
	place: 'Halle Nord, Berlin',
	cancelled: false,
	cover: { src: picture(1200, 630, '#14061f', '#f852c9'), ground: '#14061f' },
	lineup: [
		{ name: 'Neon Tide', avatar },
		{ name: 'Mira Okonkwo', avatar: null },
		{ name: 'Ferrule', avatar: picture(360, 360, '#3cc850', '#3060f0') },
		{ name: 'Kiln', avatar: null },
		{ name: 'Selector Sam', avatar: null }
	]
};

/** The charts as their card shows them: the most played tracks, each with its plays over the first's. */
export const charts: ListCardProps = {
	title: 'Charts',
	summary: 'The tracks Local Network DJs played most in the last 30 days',
	lead: 'rank',
	rows: [
		{ lead: '1', name: 'Night Bus', note: 'Ferrule', detail: '14 plays', share: 1 },
		{
			lead: '2',
			name: 'Low Tide (Dub) with a remix credit too long for one line',
			note: 'Mira Okonkwo',
			detail: '9 plays',
			share: 9 / 14
		},
		{
			lead: '3',
			name: 'Signal Path',
			note: 'Kiln, Ferrule and a collective of selectors',
			detail: '6 plays',
			share: 6 / 14
		},
		{ lead: '4', name: 'Undertow', note: null, detail: '3 plays', share: 3 / 14 },
		{ lead: '5', name: 'Glass Floor', note: 'Ava Lind', detail: '1 play', share: 1 / 14 }
	],
	empty: 'Nothing played in that time yet.'
};

/** The charts' rows with a name in each script the cards draw, and the next one as its note. */
export const rowsInScripts: ListCardProps['rows'] = charts.rows.map((row, i) => ({
	...row,
	name: Object.values(scripts)[i],
	note: Object.values(scripts)[i + 1]
}));

/** The Shows page as its card shows it: its next nights. */
export const shows: ListCardProps = {
	title: 'Shows',
	summary: 'Upcoming shows by DJs on Local Network',
	lead: 'night',
	rows: [
		{ lead: 'Sat 14 Nov', name: 'Tidal Hours: Winter', note: 'Halle Nord, Berlin', detail: null, share: null },
		{
			lead: 'Fri 20 Nov',
			name: 'Low End Theory with a name too long for one line of the card',
			note: 'Tresor, Berlin',
			detail: null,
			share: null
		},
		{ lead: 'Wed 9 Dec', name: 'Neon Tide at Café Oto', note: 'London', detail: null, share: null },
		{ lead: 'Sat 12 Dec', name: 'Kiln All Night', note: 'Rex, Paris', detail: null, share: null },
		{ lead: 'Fri 18 Dec', name: 'Glass Floor', note: 'Lisbon', detail: null, share: null }
	],
	empty: 'No shows announced yet.'
};

/** Find DJs as its card shows it: the five cities with the most DJs. */
export const djs: ListCardProps = {
	title: 'Find DJs',
	summary: '128 DJs in 14 cities, by sound, place, fee and slot',
	lead: null,
	rows: [
		{ lead: '1', name: 'Berlin', note: 'DE', detail: '42 DJs', share: 1 },
		{ lead: '2', name: 'London', note: 'GB', detail: '31 DJs', share: 31 / 42 },
		{ lead: '3', name: 'Montréal', note: 'CA', detail: '12 DJs', share: 12 / 42 },
		{ lead: '4', name: 'Lisbon', note: 'PT', detail: '9 DJs', share: 9 / 42 },
		{ lead: '5', name: 'Tokyo', note: 'JP', detail: '6 DJs', share: 6 / 42 }
	],
	empty: 'No DJs listed yet.'
};

/** The Artists page as its card shows it: the artists whose tracks were played most. */
export const artists: ListCardProps = {
	title: 'Artists',
	summary: 'Whose tracks Local Network DJs play most, and where',
	lead: 'rank',
	rows: [
		{ lead: '1', name: 'Ferrule', note: '4 DJs', detail: '20 plays', share: 1 },
		{ lead: '2', name: 'Mira Okonkwo', note: '3 DJs', detail: '9 plays', share: 9 / 20 },
		{ lead: '3', name: 'Kiln', note: '2 DJs', detail: '6 plays', share: 6 / 20 },
		{ lead: '4', name: 'Ava Lind', note: '2 DJs', detail: '3 plays', share: 3 / 20 },
		{ lead: '5', name: 'Neon Tide', note: '1 DJ', detail: '1 play', share: 1 / 20 }
	],
	empty: 'No tracks played yet.'
};

/** How many DJs the site's card says are listed. */
export const listed: SiteCardProps['listed'] = { djs: 128, cities: 14 };
