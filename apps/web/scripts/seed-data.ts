import type { CLAIM_RELATIONSHIPS } from '../src/lib/taxonomy/options.ts';
import type { ProfileRecord, ProjectProfile } from '../src/lib/types.ts';

type ClaimRelationship = (typeof CLAIM_RELATIONSHIPS)[number]['value'];

const at = (lat: number, lng: number) => ({ latE6: Math.round(lat * 1e6), lngE6: Math.round(lng * 1e6) });

/** Demo projects for local development. All fictional. */
export const DEMO_PROJECTS: ProjectProfile[] = [
	{
		name: 'Neon Tide',
		kind: 'solo',
		tagline: 'Rolling, hypnotic techno for late rooms',
		bio: 'Neon Tide plays long, patient techno sets that build from dub textures into peak-time pressure. Resident at a warehouse series for four years.',
		genres: ['techno', 'dub techno', 'hypnotic techno'],
		location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...at(52.52, 13.405) },
		travel: { radiusKm: 600, international: true },
		formats: ['vinyl', 'cdj'],
		setTypes: ['peak', 'closing', 'allNight'],
		setLength: { minMinutes: 120, maxMinutes: 480 },
		activeSince: 2014,
		capacity: { min: 150, max: 1500 },
		fees: [
			{ label: 'Club nights', tier: 'established' },
			{ label: 'Festivals', tier: 'headliner' },
			{ label: 'Community and benefit events', tier: 'community' }
		],
		links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/example-neon-tide' }],
		mixes: [{ title: 'Tidal Hours 004', url: 'https://soundcloud.com/example-neon-tide/tidal-hours-004' }],
		highlights: ['Four-year residency at Halle Nord', 'Closing set, Fusion-adjacent rave 2024']
	},
	{
		name: 'Saffron Social',
		kind: 'duo',
		tagline: 'Disco, boogie, and edits for daytime dancers',
		genres: ['disco', 'boogie', 'edits', 'nu-disco'],
		location: { city: 'Berlin', country: 'DE', ...at(52.49, 13.43) },
		travel: { radiusKm: 150 },
		formats: ['vinyl'],
		setTypes: ['daytime', 'warmup', 'b2b'],
		capacity: { min: 50, max: 600 },
		fees: [{ tier: 'emerging' }],
		lookingFor: 'Open-air day parties, rooftop sessions, and cafe Sundays.'
	},
	{
		name: 'Lowkey Lagos',
		kind: 'collective',
		tagline: 'Amapiano and afro house crew',
		genres: ['amapiano', 'afro house', 'afrobeats', 'gqom'],
		location: { city: 'London', region: 'England', country: 'GB', ...at(51.5072, -0.1276) },
		travel: { radiusKm: 400, international: true },
		formats: ['cdj', 'controller'],
		setTypes: ['peak', 'b2b', 'allNight'],
		capacity: { min: 200, max: 2500 },
		fees: [{ tier: 'established' }],
		activeSince: 2019
	},
	{
		name: 'Pirate Signal',
		kind: 'solo',
		tagline: 'Jungle, garage, and everything in between',
		genres: ['jungle', 'drum and bass', 'uk garage', 'breaks'],
		location: { city: 'London', country: 'GB', ...at(51.54, -0.05) },
		travel: { radiusKm: 120 },
		formats: ['vinyl', 'cdj'],
		setTypes: ['peak', 'afterhours'],
		capacity: { min: 80, max: 800 },
		fees: [{ tier: 'emerging' }]
	},
	{
		name: 'Velvet Static',
		kind: 'solo',
		tagline: 'Queer club classics and ballroom heat',
		genres: ['ballroom', 'house', 'jersey club', 'hyperpop'],
		location: { city: 'Brooklyn', region: 'New York', country: 'US', ...at(40.6782, -73.9442) },
		travel: { radiusKm: 300 },
		formats: ['cdj', 'controller'],
		setTypes: ['peak', 'warmup'],
		capacity: { min: 100, max: 1200 },
		fees: [{ tier: 'established' }],
		pronouns: 'she/they'
	},
	{
		name: 'Sundial Soundsystem',
		kind: 'group',
		tagline: 'Balearic and downtempo for golden hours',
		genres: ['balearic', 'downtempo', 'ambient', 'disco'],
		location: { city: 'Los Angeles', region: 'California', country: 'US', ...at(34.0522, -118.2437) },
		travel: { radiusKm: 250 },
		formats: ['vinyl', 'hybrid'],
		setTypes: ['opener', 'daytime', 'warmup'],
		capacity: { min: 40, max: 500 },
		fees: [{ tier: 'community' }]
	},
	{
		name: 'Footwork Fever',
		kind: 'solo',
		tagline: '160 bpm and climbing',
		genres: ['footwork', 'juke', 'ghetto house', 'chicago house'],
		location: { city: 'Chicago', region: 'Illinois', country: 'US', ...at(41.8781, -87.6298) },
		travel: { radiusKm: 500 },
		formats: ['cdj'],
		setTypes: ['peak', 'b2b'],
		capacity: { min: 50, max: 900 },
		fees: [{ tier: 'emerging' }]
	},
	{
		name: 'Moss & Marrow',
		kind: 'live',
		tagline: 'Modular live techno and electro',
		genres: ['electro', 'techno', 'experimental'],
		location: { city: 'Austin', region: 'Texas', country: 'US', ...at(30.2672, -97.7431) },
		formats: ['modular', 'live'],
		setTypes: ['liveSet', 'peak'],
		setLength: { minMinutes: 45, maxMinutes: 90 },
		capacity: { min: 50, max: 700 },
		fees: [{ tier: 'emerging' }]
	},
	{
		name: 'Harbour Lights',
		kind: 'solo',
		tagline: 'Melodic house and progressive journeys',
		genres: ['melodic techno', 'progressive house', 'deep house'],
		location: { city: 'Melbourne', region: 'Victoria', country: 'AU', ...at(-37.8136, 144.9631) },
		travel: { radiusKm: 900, international: true },
		formats: ['cdj'],
		setTypes: ['warmup', 'peak', 'closing'],
		capacity: { min: 100, max: 3000 },
		fees: [{ tier: 'headliner' }]
	},
	{
		name: 'Coyote Cumbia Club',
		kind: 'collective',
		tagline: 'Cumbia, dembow, and baile funk',
		genres: ['cumbia', 'dembow', 'baile funk', 'reggaeton'],
		location: { city: 'Mexico City', region: 'CDMX', country: 'MX', ...at(19.4326, -99.1332) },
		travel: { radiusKm: 300 },
		formats: ['controller', 'cdj'],
		setTypes: ['peak', 'b2b', 'allNight'],
		capacity: { min: 100, max: 2000 },
		fees: [{ tier: 'emerging' }]
	},
	{
		name: 'Glasshouse',
		kind: 'solo',
		tagline: 'Wedding-proof open format with taste',
		genres: ['open format', 'top 40', 'r&b', 'throwbacks'],
		location: { city: 'Toronto', region: 'Ontario', country: 'CA', ...at(43.6532, -79.3832) },
		travel: { radiusKm: 200 },
		formats: ['controller'],
		setTypes: ['allNight', 'warmup'],
		capacity: { min: 50, max: 800 },
		fees: [{ tier: 'established' }]
	},
	{
		name: 'Halflight',
		kind: 'solo',
		tagline: 'Deep, dubby house for small rooms',
		genres: ['deep house', 'lo-fi house', 'dub techno'],
		location: { city: 'Potsdam', region: 'Brandenburg', country: 'DE', ...at(52.3906, 13.0645) },
		travel: { radiusKm: 80 },
		formats: ['vinyl'],
		setTypes: ['opener', 'warmup'],
		capacity: { min: 30, max: 300 },
		fees: [{ tier: 'community' }]
	}
];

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
			basics: { name: 'Pirate Signal', location: { city: 'London', country: 'GB', ...at(51.54, -0.05) } },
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
				location: { city: 'Brooklyn', region: 'New York', country: 'US', ...at(40.6782, -73.9442) }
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
				location: { city: 'Chicago', region: 'Illinois', country: 'US', ...at(41.8781, -87.6298) }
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
				location: { city: 'Melbourne', region: 'Victoria', country: 'AU', ...at(-37.8136, 144.9631) }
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
				location: { city: 'Toronto', region: 'Ontario', country: 'CA', ...at(43.6532, -79.3832) }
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
				location: { city: 'Potsdam', region: 'Brandenburg', country: 'DE', ...at(52.3906, 13.0645) }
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
 * What locallibrary would publish for neon.test, who manages Neon Tide: playing stats and three
 * sets. The tracks, artists and labels are the made-up ones from src/lib/mix/sample.ts.
 */
export const DEMO_DJ_PROFILE = {
	generatedAt: '2026-10-01T09:00:00.000Z',
	precision: 'rounded',
	basis: 'plays',
	headline: 'Hypnotic techno between 126 and 134 BPM, mixed in key',
	tags: [{ name: 'Mixes in key' }, { name: 'Long blends' }, { name: 'Builds through the night' }],
	sets: { total: { atLeast: 40 }, since: 2016, medianTracks: 22 },
	tempo: { low: 126, high: 134, median: 130 },
	arc: { builds: 70, steady: 20, windsDown: 10 },
	mixing: { harmonic: 85, smoothTempo: 90, genreChanges: 15 },
	keys: { top: [{ key: '8A' }, { key: '9A' }, { key: '7A' }, { key: '10A' }], minor: 80 },
	energy: { high: 40, mid: 45, low: 15 },
	genres: [
		{ name: 'techno', share: 55 },
		{ name: 'dub techno', share: 25 },
		{ name: 'hypnotic techno', share: 15 }
	],
	labels: [
		{ name: 'Cobble Records', share: 10 },
		{ name: 'Floor Two', share: 10 },
		{ name: 'Saltmarsh', share: 5 }
	],
	artists: [
		{ name: 'Ferrule', share: 10 },
		{ name: 'Kestrel Unit', share: 5 },
		{ name: 'Two Rooms', share: 5 }
	],
	era: { medianYear: 2021, recent: 35 },
	signature: [
		{ title: 'Night Bus', artist: 'Ferrule', bpmCentis: 12400, key: '8A' },
		{ title: 'Halogen', artist: 'Two Rooms', bpmCentis: 12600, key: '9A' },
		{ title: 'Static Bloom', artist: 'Kestrel Unit', bpmCentis: 12800, key: '3B' }
	],
	prep: { hotCues: 90, memoryCues: 60, loops: 20 },
	collection: { tracks: { atLeast: 3000 }, playlists: { count: 48 } }
};

/** YYYY-MM-DD `days` before today, so the demo sets stay in the charts' default last 30 days. */
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

const address = (name: string, locality: string, country: string) => ({
	$type: 'community.lexicon.location.address',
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
		title: 'Night Bus',
		artist: 'Ferrule',
		artists: [ARTIST.ferrule],
		isrc: 'DEA622600101',
		recordingMbId: 'mbid:6f1c2d84-3b9e-4c1a-9d57-0e2b8a4f7c31',
		bpmCentis: 12400,
		key: '8A'
	},
	signalPath: {
		title: 'Signal Path',
		artist: 'Mira Okonkwo',
		artists: [ARTIST.mira],
		isrc: 'GBKQU2600214',
		recordingMbId: 'mbid:b48e0a3f-92c1-4d65-8f0e-5a7c13d2e9b6',
		bpmCentis: 12500,
		key: '8A'
	},
	halogen: {
		title: 'Halogen',
		artist: 'Two Rooms',
		artists: [ARTIST.twoRooms],
		isrc: 'NLA112600087',
		bpmCentis: 12600,
		key: '9A'
	},
	lowTide: {
		title: 'Low Tide (Dub)',
		artist: 'Ferrule, Ava Lind',
		artists: [ARTIST.ferrule, ARTIST.avaLind],
		isrc: 'DEA622600102',
		recordingMbId: 'mbid:0e7a4c19-6d3f-4b82-a1c5-93f2b8e60d17',
		bpmCentis: 12400,
		key: '10A'
	},
	staticBloom: { title: 'Static Bloom', artist: 'Kestrel Unit', bpmCentis: 12800, key: '3B' },
	copperWire: {
		title: 'Copper Wire',
		artist: 'Ava Lind',
		artists: [ARTIST.avaLind],
		isrc: 'SEZ8B2600031',
		recordingMbId: 'mbid:5c92e1d7-4a08-4f3b-b6e9-2d7f01a8c364',
		bpmCentis: 13000,
		key: '7A'
	},
	fieldNotes: {
		title: 'Field Notes',
		artist: 'Mira Okonkwo & Ferrule',
		artists: [ARTIST.mira, ARTIST.ferrule],
		isrc: 'GBKQU2600215',
		recordingMbId: 'mbid:e2d6b7a0-8c4f-4e19-9b3d-6f05a1c7d8e2',
		bpmCentis: 12700,
		key: '9A'
	}
};

/** neon.test's Local Network profile, with the performer and promoter sections on. */
export const DEMO_PROFILE: Omit<ProfileRecord, 'createdAt' | 'updatedAt'> = {
	basics: {
		name: 'Neon',
		bio: 'Plays long techno sets in Berlin, and runs a monthly warehouse night with friends.',
		pronouns: 'they/them',
		location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...at(52.52, 13.405) },
		links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/example-neon' }]
	},
	performer: {
		tagline: 'Hypnotic techno for the last hours of the night',
		genres: ['techno', 'dub techno'],
		formats: ['vinyl', 'cdj'],
		setTypes: ['peak', 'closing'],
		setLength: { minMinutes: 120, maxMinutes: 360 },
		fees: [{ label: 'Club nights', tier: 'established' }],
		travel: { radiusKm: 600, international: true },
		highlights: ['Four-year residency at Halle Nord'],
		activeSince: 2014
	},
	promoter: {
		cities: [
			{ city: 'Berlin', country: 'DE' },
			{ city: 'Leipzig', country: 'DE' }
		]
	}
};

/** pat.test's Local Network profile: a promoter, which sending inquiries and keeping a planner need. */
export const DEMO_PROMOTER_PROFILE: Omit<ProfileRecord, 'createdAt' | 'updatedAt'> = {
	basics: { name: 'Pat', location: { city: 'Berlin', region: 'Berlin', country: 'DE', ...at(52.52, 13.405) } },
	promoter: { cities: [{ city: 'Berlin', country: 'DE' }] }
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

/**
 * DJs besides neon.test, each the DJ behind one solo demo project (see DEMO_CLAIMS) and with sets of their own, so the
 * charts rank tracks several DJs played.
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
 * A DJ staff list in Find DJs under their own name, with no project: their page is their profile, and promoters can
 * send them inquiries and save them to a planner.
 */
export const DEMO_LISTED_DJ = {
	handle: 'kestrel.test',
	password: 'kestrel-pass',
	displayName: 'Kestrel',
	profile: {
		basics: {
			name: 'Kestrel',
			bio: 'Jungle and footwork from Leeds, mostly on a Thursday.',
			location: { city: 'Leeds', country: 'GB', ...at(53.8, -1.549) }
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

/** People who manage demo projects and play no sets of their own, with the display name on their Bluesky profile. */
export const DEMO_MANAGERS = [
	{ handle: 'velvet.test', password: 'velvet-pass', displayName: 'Velvet Static' },
	{ handle: 'footwork.test', password: 'footwork-pass', displayName: 'Footwork Fever' },
	{ handle: 'halflight.test', password: 'halflight-pass', displayName: 'Halflight' },
	{ handle: 'tunde.test', password: 'tunde-pass', displayName: 'Tunde' },
	{ handle: 'imani.test', password: 'imani-pass', displayName: 'Imani' },
	{ handle: 'rowan.test', password: 'rowan-pass', displayName: 'Rowan' },
	{ handle: 'marisol.test', password: 'marisol-pass', displayName: 'Marisol' }
];

/**
 * Approved claims on the demo projects (by index in DEMO_PROJECTS): who claimed each one and how they said they're
 * connected. The seed makes every claimant a manager, and the first one the project's creator.
 */
export const DEMO_CLAIMS: { handle: string; project: number; relationship: ClaimRelationship }[] = [
	{ handle: 'neon.test', project: 0, relationship: 'self' },
	{ handle: 'neon.test', project: 1, relationship: 'member' },
	{ handle: 'tunde.test', project: 2, relationship: 'member' },
	{ handle: 'pirate.test', project: 3, relationship: 'self' },
	{ handle: 'velvet.test', project: 4, relationship: 'self' },
	{ handle: 'imani.test', project: 5, relationship: 'member' },
	{ handle: 'footwork.test', project: 6, relationship: 'self' },
	{ handle: 'rowan.test', project: 7, relationship: 'member' },
	{ handle: 'harbour.test', project: 8, relationship: 'self' },
	{ handle: 'marisol.test', project: 9, relationship: 'manager' },
	{ handle: 'glasshouse.test', project: 10, relationship: 'self' },
	{ handle: 'halflight.test', project: 11, relationship: 'self' }
];

/** The handles of a demo project's managers, in the order they claimed it. */
export const managersOf = (project: number) =>
	DEMO_CLAIMS.flatMap((claim) => (claim.project === project ? [claim.handle] : []));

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

/** The listed DJ kestrel.test's shows, `days` after the network starts. Times are on the venue's clock. */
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

/** Who follows which demo projects (indexes into DEMO_PROJECTS). */
export const DEMO_FOLLOWS = [
	{ handle: 'pat.test', project: 0 },
	{ handle: 'pat.test', project: 1 },
	{ handle: 'milo.test', project: 0 }
];
