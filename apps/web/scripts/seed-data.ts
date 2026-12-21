import { ADDRESS } from '../src/lib/places.ts';
import type { Address, ProfileRecord } from '../src/lib/types.ts';

const at = (lat: number, lng: number) => ({ latE6: Math.round(lat * 1e6), lngE6: Math.round(lng * 1e6) });

type DemoCity = { locality: string; region?: string; country: string };

/** The demo profiles' cities with their points, which dev-network writes as the city search would. */
export const DEMO_CITY_POINTS: { city: DemoCity; point: { latE6: number; lngE6: number } }[] = [];

/** A demo profile's city as it names it, with its point at `lat`, `lng` kept in DEMO_CITY_POINTS. */
function city(place: DemoCity, lat: number, lng: number): Address {
	DEMO_CITY_POINTS.push({ city: place, point: at(lat, lng) });

	return { $type: ADDRESS, ...place };
}

/** A demo profile, as its account's own repo holds it. */
type DemoProfile = Omit<ProfileRecord, 'createdAt' | 'updatedAt'>;

/**
 * DJs who play under their own name besides neon.test and kestrel.test: each one's handle and profile, which staff
 * list in Find DJs. All fictional.
 */
export const DEMO_DJ_PROFILES = [
	{
		handle: 'pirate.test',
		profile: {
			basics: { name: 'Pirate Signal', location: city({ locality: 'London', country: 'GB' }, 51.54, -0.05) },
			performer: {
				tagline: 'Jungle, garage, and everything in between',
				genres: ['jungle', 'drum and bass', 'uk garage', 'breaks'],
				travel: { radiusKm: 120 },
				formats: ['vinyl', 'cdj'],
				setTypes: ['peak', 'afterhours'],
				capacity: { min: 80, max: 800 },
				fees: [{ tier: 'emerging' }]
			},
			takesInquiries: true
		}
	},
	{
		handle: 'velvet.test',
		profile: {
			basics: {
				name: 'Velvet Static',
				pronouns: 'she/they',
				location: city({ locality: 'Brooklyn', region: 'New York', country: 'US' }, 40.6782, -73.9442)
			},
			performer: {
				tagline: 'Queer club classics and ballroom heat',
				genres: ['ballroom', 'house', 'jersey club', 'hyperpop'],
				travel: { radiusKm: 300 },
				formats: ['cdj', 'controller'],
				setTypes: ['peak', 'warmup'],
				capacity: { min: 100, max: 1200 },
				fees: [{ tier: 'established' }]
			},
			takesInquiries: true
		}
	},
	{
		handle: 'footwork.test',
		profile: {
			basics: {
				name: 'Footwork Fever',
				location: city({ locality: 'Chicago', region: 'Illinois', country: 'US' }, 41.8781, -87.6298)
			},
			performer: {
				tagline: '160 bpm and climbing',
				genres: ['footwork', 'juke', 'ghetto house', 'chicago house'],
				travel: { radiusKm: 500 },
				formats: ['cdj'],
				setTypes: ['peak', 'b2b'],
				capacity: { min: 50, max: 900 },
				fees: [{ tier: 'emerging' }]
			}
		}
	},
	{
		handle: 'harbour.test',
		profile: {
			basics: {
				name: 'Harbour Lights',
				location: city({ locality: 'Melbourne', region: 'Victoria', country: 'AU' }, -37.8136, 144.9631)
			},
			performer: {
				tagline: 'Melodic house and progressive journeys',
				genres: ['melodic techno', 'progressive house', 'deep house'],
				travel: { radiusKm: 900, international: true },
				formats: ['cdj'],
				setTypes: ['warmup', 'peak', 'closing'],
				capacity: { min: 100, max: 3000 },
				fees: [{ tier: 'headliner' }]
			},
			takesInquiries: true
		}
	},
	{
		handle: 'glasshouse.test',
		profile: {
			basics: {
				name: 'Glasshouse',
				location: city({ locality: 'Toronto', region: 'Ontario', country: 'CA' }, 43.6532, -79.3832)
			},
			performer: {
				tagline: 'Wedding-proof open format with taste',
				genres: ['open format', 'top 40', 'r&b', 'throwbacks'],
				travel: { radiusKm: 200 },
				formats: ['controller'],
				setTypes: ['allNight', 'warmup'],
				capacity: { min: 50, max: 800 },
				fees: [{ tier: 'established' }]
			}
		}
	},
	{
		handle: 'halflight.test',
		profile: {
			basics: {
				name: 'Halflight',
				location: city({ locality: 'Potsdam', region: 'Brandenburg', country: 'DE' }, 52.3906, 13.0645)
			},
			performer: {
				tagline: 'Deep, dubby house for small rooms',
				genres: ['deep house', 'lo-fi house', 'dub techno'],
				travel: { radiusKm: 80 },
				formats: ['vinyl'],
				setTypes: ['opener', 'warmup'],
				capacity: { min: 30, max: 300 },
				fees: [{ tier: 'community' }]
			},
			takesInquiries: true
		}
	}
] satisfies { handle: string; profile: DemoProfile }[];

/**
 * What locallibrary would publish for neon.test: library stats and three
 * sets. The tracks, artists and labels are the made-up ones from src/lib/mix/sample.ts.
 */
export const DEMO_DJ_PROFILE = {
	generatedAt: '2026-10-01T09:00:00.000Z',
	precision: 'rounded',
	basis: 'plays',
	sets: { total: { atLeast: 40 }, since: 2016, medianTracks: 22 },
	energy: { high: 40, mid: 45, low: 15 },
	genres: [
		{ name: 'techno', share: 55 },
		{ name: 'dub techno', share: 25 },
		{ name: 'hypnotic techno', share: 15 }
	],
	artists: [
		{ name: 'Ferrule', share: 10 },
		{ name: 'Kestrel Unit', share: 5 },
		{ name: 'Two Rooms', share: 5 }
	],
	era: { medianYear: 2021, recent: 35 },
	library: { tracks: { atLeast: 3000 }, playlists: { count: 48 } },
	players: [{ model: 'CDJ-3000' }, { model: 'DJM-A9' }]
};

/** YYYY-MM-DD `days` before today, so the demo sets stay in the charts' default last 30 days. */
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const address = (name: string, locality: string, country: string) => ({
	$type: ADDRESS,
	name,
	locality,
	country
});

/**
 * Made-up artists with made-up MusicBrainz IDs and ISRCs, shaped as locallibrary writes them, so the artist pages
 * and charts have something to count: most tracks carry IDs, one only an ISRC, one nothing but its credit.
 */
const ARTIST = {
	ferrule: { artistName: 'Ferrule', artistMbId: 'mbid:2a8e4f60-1c3b-4d7e-9a05-6b1f0c2d3e41' },
	mira: { artistName: 'Mira Okonkwo', artistMbId: 'mbid:7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72' },
	twoRooms: { artistName: 'Two Rooms' },
	avaLind: { artistName: 'Ava Lind', artistMbId: 'mbid:c13f5a88-0d2e-4b9c-a6f4-81e07b3d9c55' },
	kestrel: { artistName: 'Kestrel Unit' }
};

const TRACK = {
	nightBus: {
		trackName: 'Night Bus',
		artist: 'Ferrule',
		artists: [ARTIST.ferrule],
		isrc: 'DEA622600101',
		recordingMbId: 'mbid:6f1c2d84-3b9e-4c1a-9d57-0e2b8a4f7c31',
		bpmCentis: 12400,
		key: '8A'
	},
	signalPath: {
		trackName: 'Signal Path',
		artist: 'Mira Okonkwo',
		artists: [ARTIST.mira],
		isrc: 'GBKQU2600214',
		recordingMbId: 'mbid:b48e0a3f-92c1-4d65-8f0e-5a7c13d2e9b6',
		bpmCentis: 12500,
		key: '8A'
	},
	halogen: {
		trackName: 'Halogen',
		artist: 'Two Rooms',
		artists: [ARTIST.twoRooms],
		isrc: 'NLA112600087',
		bpmCentis: 12600,
		key: '9A'
	},
	lowTide: {
		trackName: 'Low Tide (Dub)',
		artist: 'Ferrule, Ava Lind',
		artists: [ARTIST.ferrule, ARTIST.avaLind],
		isrc: 'DEA622600102',
		recordingMbId: 'mbid:0e7a4c19-6d3f-4b82-a1c5-93f2b8e60d17',
		bpmCentis: 12400,
		key: '10A'
	},
	staticBloom: { trackName: 'Static Bloom', artist: 'Kestrel Unit', bpmCentis: 12800, key: '3B' },
	copperWire: {
		trackName: 'Copper Wire',
		artist: 'Ava Lind',
		artists: [ARTIST.avaLind],
		isrc: 'SEZ8B2600031',
		recordingMbId: 'mbid:5c92e1d7-4a08-4f3b-b6e9-2d7f01a8c364',
		bpmCentis: 13000,
		key: '7A'
	},
	fieldNotes: {
		trackName: 'Field Notes',
		artist: 'Mira Okonkwo & Ferrule',
		artists: [ARTIST.mira, ARTIST.ferrule],
		isrc: 'GBKQU2600215',
		recordingMbId: 'mbid:e2d6b7a0-8c4f-4e19-9b3d-6f05a1c7d8e2',
		bpmCentis: 12700,
		key: '9A'
	}
};

/** neon.test's Local Network profile, with the performer and promoter sections on, taking inquiries. */
export const DEMO_PROFILE: Omit<ProfileRecord, 'createdAt' | 'updatedAt'> = {
	basics: {
		name: 'Neon',
		bio: 'Plays long techno sets in Berlin, and runs a monthly warehouse night with friends.',
		pronouns: 'they/them',
		location: city({ locality: 'Berlin', region: 'Berlin', country: 'DE' }, 52.52, 13.405),
		links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/example-neon' }]
	},
	performer: {
		tagline: 'Hypnotic techno for the last hours of the night',
		genres: ['techno', 'dub techno'],
		formats: ['vinyl', 'cdj'],
		setTypes: ['peak', 'closing'],
		setLength: { minMinutes: 120, maxMinutes: 360 },
		fees: [
			{ label: 'Club nights', tier: 'established' },
			{ label: 'Festivals', tier: 'headliner' },
			{ label: 'Community and benefit events', tier: 'community' }
		],
		travel: { radiusKm: 600, international: true },
		mixes: [{ title: 'Tidal Hours 004', url: 'https://soundcloud.com/example-neon-tide/tidal-hours-004' }],
		highlights: ['Four-year residency at Halle Nord'],
		activeSince: 2014
	},
	promoter: {
		cities: [
			{ $type: ADDRESS, locality: 'Berlin', country: 'DE' },
			{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }
		]
	},
	takesInquiries: true
};

/** pat.test's Local Network profile: a promoter, which sending inquiries and keeping a planner need. */
export const DEMO_PROMOTER_PROFILE: Omit<ProfileRecord, 'createdAt' | 'updatedAt'> = {
	basics: { name: 'Pat', location: city({ locality: 'Berlin', region: 'Berlin', country: 'DE' }, 52.52, 13.405) },
	promoter: { cities: [{ $type: ADDRESS, locality: 'Berlin', country: 'DE' }] }
};

/** `tracks` in play order, starting `every` seconds apart when the set was recorded. */
const played = (tracks: object[], every?: number) =>
	tracks.map((track, i) => (every ? { ...track, startSeconds: i * every } : track));

const demoTracks = played([TRACK.nightBus, TRACK.signalPath, TRACK.halogen, TRACK.lowTide, TRACK.staticBloom], 300);

export const DEMO_DJ_SETS = [
	{
		title: 'Tidal Hours',
		date: daysAgo(3),
		kind: 'club',
		venue: 'Halle Nord',
		location: address('Halle Nord', 'Berlin', 'DE'),
		playedWith: [{ name: 'Halflight' }],
		tracks: demoTracks
	},
	{
		title: 'Late show',
		date: daysAgo(17),
		kind: 'radio',
		venue: 'Studio Nord',
		location: address('Studio Nord', 'Berlin', 'DE'),
		tracks: demoTracks.slice(0, 3)
	},
	{
		title: 'Tidal Hours 004',
		date: daysAgo(45),
		kind: 'studio',
		links: [{ uri: 'https://soundcloud.com/example-neon-tide', name: 'SoundCloud' }],
		tracks: demoTracks
	}
];

/** neon.test's Picks, one of them a promo they chose not to name. */
export const DEMO_DJ_PICKS = {
	tracks: [TRACK.copperWire, TRACK.fieldNotes, { unidentified: true }, TRACK.nightBus],
	updatedAt: '2026-10-02T09:00:00.000Z'
};

/** The playlists neon.test shares, by the key their computer keeps for each. */
export const DEMO_DJ_PLAYLISTS = {
	'3kwarmup00001': {
		name: 'Warm-up',
		tracks: [TRACK.lowTide, TRACK.halogen, TRACK.staticBloom],
		createdAt: '2026-09-20T09:00:00.000Z'
	},
	'3kpeaktime001': {
		name: 'Peak time',
		tracks: [TRACK.signalPath, { unidentified: true }, TRACK.copperWire, TRACK.fieldNotes],
		createdAt: '2026-09-28T09:00:00.000Z'
	}
};

/**
 * DJs besides neon.test with sets of their own (each with a profile in DEMO_DJ_PROFILES), so the charts rank tracks
 * several DJs played.
 */
export const DEMO_DJS = [
	{
		handle: 'harbour.test',
		password: 'harbour-pass',
		sets: [
			{
				title: 'Sunday session',
				date: daysAgo(6),
				kind: 'club',
				venue: 'Waschhaus',
				location: address('Waschhaus', 'Potsdam', 'DE'),
				tracks: [
					TRACK.copperWire,
					TRACK.nightBus,
					TRACK.signalPath,
					{ unidentified: true },
					TRACK.fieldNotes,
					TRACK.halogen
				]
			},
			{
				title: 'Halle Nord warm-up',
				date: daysAgo(3),
				kind: 'club',
				venue: 'Halle Nord',
				location: address('Halle Nord', 'Berlin', 'DE'),
				tracks: [TRACK.staticBloom, TRACK.nightBus, TRACK.copperWire]
			}
		]
	},
	{
		handle: 'pirate.test',
		password: 'pirate-pass',
		sets: [
			{
				title: 'Rooftop',
				date: daysAgo(9),
				kind: 'club',
				venue: 'Corsica Studios',
				location: address('Corsica Studios', 'London', 'GB'),
				tracks: played([TRACK.signalPath, TRACK.halogen, TRACK.nightBus, TRACK.copperWire, TRACK.lowTide], 420)
			},
			{
				title: 'Pirate Signal radio',
				date: daysAgo(52),
				kind: 'radio',
				venue: 'Balamii',
				location: address('Balamii', 'London', 'GB'),
				tracks: played([TRACK.fieldNotes, TRACK.signalPath, TRACK.staticBloom], 360)
			}
		]
	},
	{
		handle: 'glasshouse.test',
		password: 'glasshouse-pass',
		sets: [
			{
				title: 'Glasshouse at Pirate Signal',
				date: daysAgo(12),
				kind: 'festival',
				venue: 'Corsica Studios',
				location: address('Corsica Studios', 'London', 'GB'),
				tracks: [TRACK.halogen, TRACK.signalPath, TRACK.copperWire, TRACK.fieldNotes]
			},
			{
				title: 'Long night',
				date: daysAgo(48),
				kind: 'club',
				venue: 'Bambi',
				location: address('Bambi', 'Toronto', 'CA'),
				tracks: [TRACK.fieldNotes, TRACK.nightBus, TRACK.staticBloom, TRACK.signalPath]
			}
		]
	}
];

/**
 * A DJ staff list in Find DJs who plays nowhere else: their page is their profile, and promoters can send them
 * inquiries and save them to a planner.
 */
export const DEMO_LISTED_DJ = {
	handle: 'kestrel.test',
	password: 'kestrel-pass',
	displayName: 'Kestrel',
	profile: {
		basics: {
			name: 'Kestrel',
			bio: 'Jungle and footwork from Leeds, mostly on a Thursday.',
			location: city({ locality: 'Leeds', country: 'GB' }, 53.8, -1.549)
		},
		performer: {
			tagline: 'Rollers for small rooms',
			genres: ['jungle', 'footwork'],
			formats: ['cdj'],
			setTypes: ['peak'],
			fees: [{ tier: 'emerging' }]
		},
		takesInquiries: true
	} satisfies Omit<ProfileRecord, 'createdAt' | 'updatedAt'>
};

/** DJs with a profile and no sets of their own. */
export const DEMO_PEOPLE = [
	{ handle: 'velvet.test', password: 'velvet-pass', displayName: 'Velvet Static' },
	{ handle: 'footwork.test', password: 'footwork-pass', displayName: 'Footwork Fever' },
	{ handle: 'halflight.test', password: 'halflight-pass', displayName: 'Halflight' }
];

/**
 * neon.test's press kits, held by the root: one for clubs that people ask to see, one for festivals anyone signed in
 * can open, and one for radio. Each is the public record and the private part.
 */
export const DEMO_EPKS = [
	{
		title: 'Clubs',
		headline: 'Rolling, hypnotic techno for late rooms',
		bio: 'Neon Tide plays long, patient techno sets that build from dub textures into peak-time pressure.',
		access: { bookedWith: 'auto', following: 'auto', promoters: 'review', anyone: 'review' },
		publicMixes: [0],
		content: {
			bio: 'Neon Tide plays long, patient techno sets that build from dub textures into peak-time pressure. Resident at Halle Nord for four years, closing sets most months, and a regular on Late Show radio.',
			mixes: [
				{ title: 'Halle Nord closing set (promo)', url: 'https://soundcloud.com/example-neon-tide/halle-nord-closing' }
			],
			quotes: [{ text: 'The best closing set we had all year.', source: 'Halle Nord' }],
			contact: { email: 'bookings@neon-tide.test', note: 'Replies within two days' },
			techRider: '2x CDJ-3000, DJM-V10, two booth monitors'
		}
	},
	{
		title: 'Festivals',
		headline: 'Big-room sets with a dub undertow',
		bio: 'Neon Tide brings the long build of a club night to a festival stage, from dub textures to peak-time techno.',
		access: { bookedWith: 'auto', following: 'auto', promoters: 'auto', anyone: 'auto' },
		publicMixes: [0],
		content: { contact: { email: 'festivals@neon-tide.test' } }
	},
	{
		title: 'Radio',
		headline: 'Two-hour guest mixes for late-night radio',
		bio: 'Neon Tide records long-form guest mixes that drift from ambient dub into rolling techno.',
		access: { bookedWith: 'auto', following: 'review', promoters: 'review', anyone: 'review' },
		publicMixes: [0],
		content: { contact: { email: 'radio@neon-tide.test' } }
	}
];

/** neon.test's shows, `days` after the network starts. Times are on the venue's clock. */
export const DEMO_SHOWS = [
	{
		days: 3,
		show: {
			name: 'Tidal Hours',
			start: '23:00',
			end: '06:00',
			venue: 'Halle Nord',
			location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...at(52.536, 13.37) },
			tickets: 'https://tickets.example/tidal-hours'
		}
	},
	{
		days: 16,
		show: {
			name: 'Neon Tide all night long',
			start: '22:00',
			venue: 'Uebel & Gefährlich',
			location: { city: 'Hamburg', region: 'Hamburg', country: 'DE', ...at(53.5562, 9.9684) },
			tickets: 'https://tickets.example/all-night-long'
		}
	},
	{
		days: 23,
		show: {
			name: 'Closing party',
			start: '23:00',
			end: '08:00',
			venue: 'Halle Nord',
			location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...at(52.536, 13.37) },
			cancelled: true
		}
	}
];

/** Who follows which DJ, by handle. */
export const DEMO_FOLLOWS = [
	{ handle: 'pat.test', dj: 'neon.test' },
	{ handle: 'milo.test', dj: 'neon.test' }
];
