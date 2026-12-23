/**
 * Pages' schema.org structured data (JSON-LD), which search engines read for who or what a page is about. Each
 * builder takes the page's metadata, so the addresses in it are the same absolute ones the head names, and only the
 * fields of a performer or profile it reads.
 */
import { type DjSet, setName } from '#lib/dj.ts';
import type { EpkRecord } from '#lib/epk.ts';
import type { EventPageView } from '#lib/events.ts';
import type { PageMeta } from '#lib/meta.ts';
import type { MixReport } from '#lib/mix/report.ts';
import type { JsonLd, JsonLdNode } from '#lib/structured-data.ts';
import { musicBrainzUrl, trackArtists } from '#lib/supports.ts';
import { addressOf } from '#lib/places.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { spacePagePath } from '#lib/space-paths.ts';
import type {
	Address,
	BasicsSection,
	PerformerSection,
	ProfileLink,
	ProfileRecord,
	ProfileView,
	RecordLocation
} from '#lib/types.ts';
import { isWebUrl } from '#lib/web-url.ts';
import type { VenueView } from './services/venues';

/** A page's structured data, from its metadata. */
export type JsonLdBuilder = (meta: PageMeta) => JsonLdNode;

/** A page's structured data in schema.org's vocabulary (see `listed` for which pages get it). */
export const jsonLdFor = (meta: PageMeta, build: JsonLdBuilder): JsonLd => ({
	'@context': 'https://schema.org',
	...build(meta)
});

/** Other pages about the same performer or person: the links they listed that a page would make clickable. */
function sameAs(links: ProfileLink[] | undefined): { sameAs?: string[] } {
	const urls = (links ?? []).map((link) => link.url).filter(isWebUrl);

	return urls.length ? { sameAs: urls } : {};
}

/** `PT1H58M12S`, the ISO 8601 duration search engines read, or undefined under a second. */
function isoDuration(seconds: number): string | undefined {
	const s = Math.round(seconds);

	if (s < 1) return undefined;
	const units = { H: Math.floor(s / 3600), M: Math.floor((s % 3600) / 60), S: s % 60 };

	return `PT${Object.entries(units)
		.map(([unit, n]) => (n ? `${n}${unit}` : ''))
		.join('')}`;
}

/** A mix report's date is whatever the DJ typed, so only a calendar date is passed on. */
const isoDate = (date: string | undefined) => (date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined);

/**
 * Someone's own picture, absolute, or nothing without one. Never the page's link preview picture, which can be a card
 * made for the page rather than a picture of them.
 */
const picture = (avatarUrl: string | null, base: string): { image?: string } =>
	avatarUrl ? { image: new URL(avatarUrl, base).href } : {};

/** What a performer's structured data reads of a DJ: who they are, where their page is, and what they play. */
export type PerformerPage = {
	name: string;
	/** Their public page. */
	href: string;
	avatarUrl: string | null;
	tagline?: string;
	genres?: string[];
	location?: RecordLocation;
	links?: ProfileLink[];
};

/** An address as schema.org has one, with only the parts it has. */
const postalAddress = ({ street, locality, region, postalCode, country }: Omit<Address, '$type' | 'name'>) => ({
	'@type': 'PostalAddress',
	...(street && { streetAddress: street }),
	...(locality && { addressLocality: locality }),
	...(region && { addressRegion: region }),
	...(postalCode && { postalCode }),
	addressCountry: country
});

/** A performer, as schema.org has one: a MusicGroup, which it says can be a solo musician too. */
function musicGroup(performer: PerformerPage, base: string) {
	const { name, tagline, genres = [], links } = performer;
	const address = addressOf(performer.location);

	return {
		'@type': 'MusicGroup',
		name,
		url: new URL(performer.href, base).href,
		...picture(performer.avatarUrl, base),
		...(tagline && { description: tagline }),
		...(genres.length > 0 && { genre: genres }),
		...(address && {
			location: {
				'@type': 'Place',
				// Only the town a performer is from, never a street their record might hold.
				address: postalAddress({ locality: address.locality, region: address.region, country: address.country })
			}
		}),
		...sameAs(links)
	};
}

/** A performer's page: a profile page about them, created and changed when their record was (their profile says). */
export const performerProfile =
	(
		performer: PerformerPage,
		{ createdAt, updatedAt }: { createdAt?: string; updatedAt?: string } = {}
	): JsonLdBuilder =>
	(meta) => ({
		'@type': 'ProfilePage',
		url: meta.url,
		...(createdAt && { dateCreated: createdAt }),
		...(updatedAt && { dateModified: updatedAt }),
		mainEntity: musicGroup(performer, meta.url)
	});

/** A press kit, from its public part only: a profile page about its performer, named for the kit. */
export const pressKitProfile =
	(performer: PerformerPage, record: Pick<EpkRecord, 'title' | 'headline'>): JsonLdBuilder =>
	(meta) => ({
		'@type': 'ProfilePage',
		name: record.title,
		url: meta.url,
		...(record.headline && { description: record.headline }),
		mainEntity: musicGroup(performer, meta.url)
	});

/** A mix's tracklist page: the recording, by its performer. */
export const mixRecording =
	(
		performer: Pick<PerformerPage, 'name' | 'href' | 'avatarUrl'>,
		mix: { title: string },
		report: { mix: Pick<MixReport['mix'], 'durationSecs' | 'date'> }
	): JsonLdBuilder =>
	(meta) => {
		const duration = isoDuration(report.mix.durationSecs);
		const date = isoDate(report.mix.date);

		return {
			'@type': 'MusicRecording',
			name: mix.title,
			url: meta.url,
			byArtist: { '@type': 'MusicGroup', name: performer.name, url: new URL(performer.href, meta.url).href },
			...(duration && { duration }),
			...picture(performer.avatarUrl, meta.url),
			...(date && { dateCreated: date })
		};
	};

/** A person's profile, when they have a profile record: a profile page about them. */
export const personProfile =
	(
		profile: Pick<ProfileView, 'avatarUrl'> & {
			record: Pick<ProfileRecord, 'createdAt' | 'updatedAt'> & {
				basics: Pick<BasicsSection, 'links'>;
				performer?: Pick<PerformerSection, 'tagline'>;
			};
		},
		name: string
	): JsonLdBuilder =>
	(meta) => ({
		'@type': 'ProfilePage',
		url: meta.url,
		dateCreated: profile.record.createdAt,
		dateModified: profile.record.updatedAt,
		mainEntity: {
			'@type': 'Person',
			name,
			url: meta.url,
			...picture(profile.avatarUrl, meta.url),
			...(profile.record.performer?.tagline && { description: profile.record.performer.tagline }),
			...sameAs(profile.record.basics.links)
		}
	});

/** A DJ's set: the tracks they played, in order, as a playlist by them. Tracks they left unnamed are left out. */
export const setPlaylist =
	(
		set: Pick<DjSet, 'title' | 'venue' | 'location' | 'date' | 'tracks'>,
		dj: { name: string; path: string }
	): JsonLdBuilder =>
	(meta) => {
		const tracks = set.tracks.flatMap((track) => {
			if (track.unidentified || !track.trackName) return [];

			const artists = trackArtists(track).map(({ name, mbid }) => ({
				'@type': 'MusicGroup',
				name,
				...(mbid && { sameAs: [musicBrainzUrl('artist', mbid)] })
			}));

			return [{ '@type': 'MusicRecording', name: track.trackName, ...(artists.length > 0 && { byArtist: artists }) }];
		});

		return {
			'@type': 'MusicPlaylist',
			name: setName(set),
			url: meta.url,
			// The set's schema takes only a calendar date.
			dateCreated: set.date,
			numTracks: set.tracks.length,
			creator: { '@type': 'Person', name: dj.name, url: new URL(dj.path, meta.url).href },
			...(tracks.length > 0 && { track: tracks })
		};
	};

/** An artist the directory knows by MusicBrainz ID, with MusicBrainz's page about them as the same artist. */
export const musicBrainzArtist =
	(name: string, mbid: string): JsonLdBuilder =>
	(meta) => ({
		'@type': 'MusicGroup',
		name,
		url: meta.url,
		sameAs: [musicBrainzUrl('artist', mbid)]
	});

/** An event's status as schema.org names it, for the ones the site writes. */
const EVENT_STATUSES = new Map<string, string>([
	[EVENT_STATUS.scheduled, 'https://schema.org/EventScheduled'],
	[EVENT_STATUS.rescheduled, 'https://schema.org/EventRescheduled'],
	[EVENT_STATUS.cancelled, 'https://schema.org/EventCancelled']
]);

/**
 * A listed event's page: the night, at its venue (with the address search engines need for an event), by its party,
 * with the lineup still on the site and a ticket link when it has one. See Google's event structured data.
 */
export const musicEvent =
	({
		event,
		venue,
		party
	}: {
		event: Pick<EventPageView, 'name' | 'description' | 'startsAt' | 'endsAt' | 'tickets' | 'status' | 'lineup'>;
		venue: Pick<VenueView, 'skey' | 'name' | 'address'> | null;
		party: { name: string; href: string };
	}): JsonLdBuilder =>
	(meta) => {
		const { name, description, startsAt, endsAt, tickets, status, lineup } = event;
		const eventStatus = EVENT_STATUSES.get(status);

		// Someone who has left the site keeps an empty row, which names nobody.
		const performer = lineup.flatMap(({ name: who, href, value }) =>
			value ? [{ '@type': 'MusicGroup', name: who, ...(href && { url: new URL(href, meta.url).href }) }] : []
		);

		return {
			'@type': 'MusicEvent',
			name,
			url: meta.url,
			...(description && { description }),
			...(startsAt && { startDate: startsAt }),
			...(endsAt && { endDate: endsAt }),
			...(eventStatus && { eventStatus }),
			eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
			...(venue && {
				location: {
					'@type': 'Place',
					name: venue.name,
					url: new URL(spacePagePath('venue', venue.skey, venue.name), meta.url).href,
					address: postalAddress(venue.address)
				}
			}),
			organizer: { '@type': 'Organization', name: party.name, url: new URL(party.href, meta.url).href },
			...(performer.length > 0 && { performer }),
			...(tickets && isWebUrl(tickets) && { offers: { '@type': 'Offer', url: tickets } })
		};
	};
