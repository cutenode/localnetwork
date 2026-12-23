import { describe, expect, it } from 'vitest';
import type { DjSet } from '#lib/dj.ts';
import type { PageMeta } from '#lib/meta.ts';
import type { MixReport } from '#lib/mix/report.ts';
import type { ProfileView } from '#lib/types.ts';
import { artistMeta, pageMeta, profileMeta, setMeta } from './meta';
import {
	mixRecording,
	musicEvent,
	musicBrainzArtist,
	type PerformerPage,
	performerProfile,
	personProfile,
	jsonLdFor,
	pressKitProfile,
	setPlaylist
} from './structured-data';
import { ADDRESS } from '#lib/places.ts';
import { EVENT_STATUS } from '#lib/shows.ts';

const SITE = 'https://localnetwork.test';

/** A DJ at their profile, with everything a performer can fill in. */
const dj: PerformerPage = {
	name: 'Neon Tide',
	href: '/@neon.test',
	avatarUrl: '/media/did:plc:neon/bafyavatar',
	tagline: 'Rolling techno',
	genres: ['techno', 'electro'],
	location: { $type: ADDRESS, locality: 'Berlin', region: 'BE', country: 'DE' },
	links: [
		{ kind: 'website', url: 'https://neontide.test' },
		{ kind: 'soundcloud', url: 'http://soundcloud.test/neon' },
		{ kind: 'other', url: 'javascript:alert(1)' },
		{ kind: 'other', url: 'not a link' }
	]
};

/** A DJ at their page, with only a name. */
const bare: PerformerPage = { name: 'Neon Crew', href: '/@crew.test', avatarUrl: null };

const dates = { createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z' };

const neonTide = {
	'@type': 'MusicGroup',
	name: 'Neon Tide',
	url: 'https://localnetwork.test/@neon.test',
	image: 'https://localnetwork.test/media/did:plc:neon/bafyavatar',
	description: 'Rolling techno',
	genre: ['techno', 'electro'],
	location: {
		'@type': 'Place',
		address: { '@type': 'PostalAddress', addressLocality: 'Berlin', addressRegion: 'BE', addressCountry: 'DE' }
	},
	sameAs: ['https://neontide.test', 'http://soundcloud.test/neon']
};

/** A page's metadata at `path`. */
const at = (path: string) => pageMeta(SITE, { title: 'Page', description: 'Page', path });

/**
 * A page's metadata with a link preview card for its picture, as a page without one of its own gets. Structured data
 * names the performer's or person's own picture, so none of this card may reach it.
 */
const carded = (meta: PageMeta): PageMeta => ({
	...meta,
	image: { url: 'https://localnetwork.test/og/card.png', alt: 'Local Network' }
});

const report = (mix: Partial<MixReport['mix']>): Pick<MixReport, 'mix'> => ({
	mix: { title: 'Sunday Warm-up', durationSecs: 7092, ...mix }
});

describe('jsonLdFor', () => {
	it('adds the schema.org context to what the page is about', () => {
		expect(jsonLdFor(at('/@neon.test'), () => ({ '@type': 'Thing', name: 'x' }))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'Thing',
			name: 'x'
		});
	});
});

describe('performers', () => {
	it("makes a DJ's page a profile page about a music group, with absolute addresses and web links only", () => {
		expect(jsonLdFor(carded(at(dj.href)), performerProfile(dj, dates))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'ProfilePage',
			url: 'https://localnetwork.test/@neon.test',
			dateCreated: '2026-01-01T00:00:00Z',
			dateModified: '2026-02-01T00:00:00Z',
			mainEntity: neonTide
		});
	});

	it("leaves out what a DJ hasn't filled in, and the dates when their record keeps none", () => {
		expect(jsonLdFor(carded(at(bare.href)), performerProfile(bare))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'ProfilePage',
			url: 'https://localnetwork.test/@crew.test',
			mainEntity: { '@type': 'MusicGroup', name: 'Neon Crew', url: 'https://localnetwork.test/@crew.test' }
		});
	});

	it("names an address's country alone when it has no city, and no place that isn't an address", () => {
		const entity = (location: PerformerPage['location']) =>
			jsonLdFor(at(bare.href), performerProfile({ ...bare, location }))?.mainEntity;

		expect(entity({ $type: ADDRESS, country: 'DE' })).toMatchObject({
			location: { address: { '@type': 'PostalAddress', addressCountry: 'DE' } }
		});
		expect(entity({ $type: ADDRESS, country: 'DE' })).not.toHaveProperty('location.address.addressLocality');
		expect(entity({ $type: 'app.example.place' })).not.toHaveProperty('location');
	});

	it("names a press kit's profile page for the kit, from its public part", () => {
		const record = { title: 'Summer 2026', headline: 'Out now' };

		expect(jsonLdFor(carded(at(`${dj.href}/press-kits/k1`)), pressKitProfile(dj, record))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'ProfilePage',
			name: 'Summer 2026',
			url: 'https://localnetwork.test/@neon.test/press-kits/k1',
			description: 'Out now',
			mainEntity: neonTide
		});
		expect(jsonLdFor(at('/kit'), pressKitProfile(bare, { title: 'Summer 2026' }))).not.toHaveProperty('description');
	});
});

describe('mixes', () => {
	const recording = (performer: PerformerPage, mix: Partial<MixReport['mix']>) =>
		jsonLdFor(carded(at(`${performer.href}/mixes/2`)), mixRecording(performer, { title: 'Warm-up' }, report(mix)));

	it('makes a mix a recording by its performer, with an ISO 8601 duration', () => {
		expect(recording(dj, { date: '2026-10-04' })).toEqual({
			'@context': 'https://schema.org',
			'@type': 'MusicRecording',
			name: 'Warm-up',
			url: 'https://localnetwork.test/@neon.test/mixes/2',
			byArtist: { '@type': 'MusicGroup', name: 'Neon Tide', url: 'https://localnetwork.test/@neon.test' },
			duration: 'PT1H58M12S',
			image: 'https://localnetwork.test/media/did:plc:neon/bafyavatar',
			dateCreated: '2026-10-04'
		});
	});

	it('writes only the units a duration has, and none under a second', () => {
		expect(recording(dj, { durationSecs: 3600 })?.duration).toBe('PT1H');
		expect(recording(dj, { durationSecs: 1739.6 })?.duration).toBe('PT29M');
		expect(recording(dj, { durationSecs: 45 })?.duration).toBe('PT45S');
		expect(recording(dj, { durationSecs: 3605 })?.duration).toBe('PT1H5S');
		expect(recording(dj, { durationSecs: 0.4 })).not.toHaveProperty('duration');
	});

	it("leaves out a date that isn't a calendar date, and a picture the performer hasn't got", () => {
		const jsonLd = recording(bare, { date: 'last summer' });

		expect(jsonLd).not.toHaveProperty('dateCreated');
		expect(jsonLd).not.toHaveProperty('image');
		expect(recording(dj, { date: '2026-10-04 at the boathouse' })).not.toHaveProperty('dateCreated');
	});
});

describe('sets', () => {
	const account = { did: 'did:plc:mira', handle: 'mira.test' };

	const set: Pick<DjSet, 'uri' | 'title' | 'venue' | 'location' | 'date' | 'tracks'> = {
		uri: 'at://did:plc:mira/computer.localnetwork.dj.set/3kset',
		title: 'Closing',
		date: '2026-09-01',
		venue: 'Halle Nord',
		location: { country: 'DE', locality: 'Berlin' },
		tracks: [
			{
				trackName: 'Night Bus',
				artists: [{ artistName: 'Ferrule', artistMbId: '1b4f1c3e-0000-4000-8000-000000000001' }]
			},
			{ trackName: 'Halogen', artist: 'Two Rooms' },
			{ trackName: 'Kept back', unidentified: true },
			{ startSeconds: 600 }
		]
	};

	const playlist = (fields: Partial<typeof set> = {}) => {
		const page = setMeta(SITE, account, { name: 'Mira', profile: null }, { ...set, ...fields });

		return { page, jsonLd: jsonLdFor(page, setPlaylist({ ...set, ...fields }, { name: 'Mira', path: '/@mira.test' })) };
	};

	it("makes a set a playlist by its DJ, naming only the tracks they named, at the set's page", () => {
		const { page, jsonLd } = playlist();

		expect(page).toMatchObject({
			title: 'Closing by Mira',
			description: 'Mira played 4 tracks at Halle Nord, Berlin on Sep 1, 2026.',
			url: 'https://localnetwork.test/@mira.test/sets/3kset',
			type: 'music.playlist'
		});
		expect(jsonLd).toEqual({
			'@context': 'https://schema.org',
			'@type': 'MusicPlaylist',
			name: 'Closing',
			url: 'https://localnetwork.test/@mira.test/sets/3kset',
			dateCreated: '2026-09-01',
			numTracks: 4,
			creator: { '@type': 'Person', name: 'Mira', url: 'https://localnetwork.test/@mira.test' },
			track: [
				{
					'@type': 'MusicRecording',
					name: 'Night Bus',
					byArtist: [
						{
							'@type': 'MusicGroup',
							name: 'Ferrule',
							sameAs: ['https://musicbrainz.org/artist/1b4f1c3e-0000-4000-8000-000000000001']
						}
					]
				},
				{ '@type': 'MusicRecording', name: 'Halogen', byArtist: [{ '@type': 'MusicGroup', name: 'Two Rooms' }] }
			]
		});
	});

	it('names a set without a title by its place, and leaves out what it lacks', () => {
		expect(playlist({ title: undefined }).jsonLd.name).toBe('Halle Nord, Berlin');

		const { page, jsonLd } = playlist({
			title: undefined,
			venue: undefined,
			location: undefined,
			tracks: [{ trackName: 'Alone' }]
		});

		expect(page).toMatchObject({ title: 'Untitled set by Mira', description: 'Mira played 1 track on Sep 1, 2026.' });
		expect(jsonLd.track).toEqual([{ '@type': 'MusicRecording', name: 'Alone' }]);
		expect(playlist({ tracks: [{ unidentified: true }] }).jsonLd).not.toHaveProperty('track');
	});

	it("previews with the set's card, at a version that changes with the DJ's picture as well as the set", () => {
		const face = (link: string): ProfileView => ({
			did: account.did,
			uri: 'at://did:plc:mira/computer.localnetwork.profile/self',
			cid: 'c',
			avatarUrl: `/media/did:plc:mira/${link}`,
			record: {
				basics: { name: 'Mira', avatar: { $type: 'blob', ref: { $link: link }, mimeType: 'image/jpeg', size: 1 } },
				createdAt: '2026-01-01T00:00:00Z',
				updatedAt: '2026-01-01T00:00:00Z'
			}
		});

		const image = (profile: ProfileView | null, fields: Partial<typeof set> = {}) =>
			setMeta(SITE, account, { name: 'Mira', profile }, { ...set, ...fields }).image;

		expect(image(null)).toEqual({
			url: expect.stringMatching(
				/^https:\/\/localnetwork\.test\/og\/dj\/did:plc:mira\/sets\/3kset\/[0-9a-f]{24}\.png$/
			),
			alt: 'Closing by Mira, who played 4 tracks at Halle Nord, Berlin, with the first tracks',
			width: 2400,
			height: 1260
		});
		const versions = [image(null), image(face('bafyface')), image(face('bafynew')), image(null, { title: 'Opening' })];

		expect(new Set(versions.map((picture) => picture?.url)).size).toBe(4);
	});

	it("previews a title the card's fonts can't draw with the DJ's picture, else the site's card", () => {
		const picture = { ...set, title: 'نيون' };
		const profile = { avatarUrl: '/media/did:plc:mira/bafyface', record: { basics: { name: 'Mira' } } };

		// SAFETY: setMeta reads only the profile's picture and its avatar's blob.
		expect(setMeta(SITE, account, { name: 'Mira', profile: profile as ProfileView }, picture).image).toEqual({
			url: 'https://localnetwork.test/media/did:plc:mira/bafyface',
			alt: "Mira's picture"
		});
		expect(setMeta(SITE, account, { name: 'Mira', profile: null }, picture).image).toMatchObject({
			url: 'https://localnetwork.test/og/site.png'
		});
	});
});

describe('profiles', () => {
	const profile: ProfileView = {
		did: 'did:plc:mira',
		uri: 'at://did:plc:mira/computer.localnetwork.profile/self',
		cid: 'c',
		avatarUrl: '/media/did:plc:mira/bafyface',
		record: {
			basics: {
				name: 'Mira',
				links: [
					{ kind: 'website', url: 'https://mira.test' },
					{ kind: 'other', url: 'data:text/html,hi' }
				]
			},
			performer: { tagline: 'Deep house all night' },
			createdAt: '2026-01-01T00:00:00Z',
			updatedAt: '2026-03-01T00:00:00Z'
		}
	};

	const account = { did: 'did:plc:mira', handle: 'mira.test' };

	it("makes a person's profile a profile page about them", () => {
		expect(jsonLdFor(carded(profileMeta(SITE, account, profile, 'Mira')), personProfile(profile, 'Mira'))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'ProfilePage',
			url: 'https://localnetwork.test/@mira.test',
			dateCreated: '2026-01-01T00:00:00Z',
			dateModified: '2026-03-01T00:00:00Z',
			mainEntity: {
				'@type': 'Person',
				name: 'Mira',
				url: 'https://localnetwork.test/@mira.test',
				image: 'https://localnetwork.test/media/did:plc:mira/bafyface',
				description: 'Deep house all night',
				sameAs: ['https://mira.test']
			}
		});
	});

	it('leaves out what a person has not filled in', () => {
		const plain: ProfileView = {
			...profile,
			avatarUrl: null,
			record: {
				basics: { name: 'Mira', location: { $type: ADDRESS, locality: 'Lagos', country: 'NG' } },
				createdAt: '2026-01-01T00:00:00Z',
				updatedAt: '2026-03-01T00:00:00Z'
			}
		};

		expect(
			jsonLdFor(carded(profileMeta(SITE, account, plain, 'Mira')), personProfile(plain, 'Mira'))?.mainEntity
		).toEqual({ '@type': 'Person', name: 'Mira', url: 'https://localnetwork.test/@mira.test' });
	});
});

describe('artists', () => {
	it('makes a credited artist a music group, the same as their MusicBrainz artist', () => {
		const path = '/artists/7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72';

		expect(
			jsonLdFor(
				artistMeta(SITE, 'Mira Okonkwo', path, true),
				musicBrainzArtist('Mira Okonkwo', '7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72')
			)
		).toEqual({
			'@context': 'https://schema.org',
			'@type': 'MusicGroup',
			name: 'Mira Okonkwo',
			url: `https://localnetwork.test${path}`,
			sameAs: ['https://musicbrainz.org/artist/7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72']
		});
	});
});

describe('events', () => {
	const winter = at('/party/3lzparty/3mwinter/winter-opening');

	const party = { name: 'Night Shift', href: '/party/3lzparty/night-shift' };

	const tresor = {
		skey: '3tresor',
		name: 'Tresor',
		address: { street: 'Köpenicker Str. 70', locality: 'Berlin', region: 'BE', postalCode: '10179', country: 'DE' }
	};

	it('makes a listed event a music event at its venue, by its party, with its lineup and tickets', () => {
		const event = {
			name: 'Winter Opening',
			description: 'Doors at eleven.',
			startsAt: '2026-12-05T23:00:00+01:00',
			endsAt: '2026-12-06T06:00:00+01:00',
			tickets: 'https://tickets.example/winter',
			status: EVENT_STATUS.cancelled,
			lineup: [
				{ name: 'dj.test', href: '/@dj.test', value: 'dj.test' },
				{ name: 'Kiln', href: null, value: '/act/3kiln/kiln' },
				{ name: 'Someone no longer here', href: null, value: '' }
			]
		};

		expect(jsonLdFor(winter, musicEvent({ event, venue: tresor, party }))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'MusicEvent',
			name: 'Winter Opening',
			url: 'https://localnetwork.test/party/3lzparty/3mwinter/winter-opening',
			description: 'Doors at eleven.',
			startDate: '2026-12-05T23:00:00+01:00',
			endDate: '2026-12-06T06:00:00+01:00',
			eventStatus: 'https://schema.org/EventCancelled',
			eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
			location: {
				'@type': 'Place',
				name: 'Tresor',
				url: 'https://localnetwork.test/venue/3tresor/tresor',
				address: {
					'@type': 'PostalAddress',
					streetAddress: 'Köpenicker Str. 70',
					addressLocality: 'Berlin',
					addressRegion: 'BE',
					postalCode: '10179',
					addressCountry: 'DE'
				}
			},
			organizer: {
				'@type': 'Organization',
				name: 'Night Shift',
				url: 'https://localnetwork.test/party/3lzparty/night-shift'
			},
			performer: [
				{ '@type': 'MusicGroup', name: 'dj.test', url: 'https://localnetwork.test/@dj.test' },
				{ '@type': 'MusicGroup', name: 'Kiln' }
			],
			offers: { '@type': 'Offer', url: 'https://tickets.example/winter' }
		});
	});

	it('leaves out what an event lacks, a status the site never writes, and a ticket link that is not a web page', () => {
		const event = { name: 'Winter Opening', tickets: 'javascript:alert(1)', status: 'elsewhere#postponed', lineup: [] };

		expect(jsonLdFor(winter, musicEvent({ event, venue: null, party }))).toEqual({
			'@context': 'https://schema.org',
			'@type': 'MusicEvent',
			name: 'Winter Opening',
			url: 'https://localnetwork.test/party/3lzparty/3mwinter/winter-opening',
			eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
			organizer: {
				'@type': 'Organization',
				name: 'Night Shift',
				url: 'https://localnetwork.test/party/3lzparty/night-shift'
			}
		});
	});
});
