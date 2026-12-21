import { describe, expect, it } from 'vitest';
import type { EventPageView, ListedEvent } from '#lib/events.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { flagsOff } from '#lib/testing/flags.ts';
import type { BasicsSection, PerformerSection, ProfileView } from '#lib/types.ts';
import {
	artistMeta,
	eventMeta,
	listed,
	listPreview,
	mixMeta,
	pageMeta,
	partyMeta,
	performerImage,
	pressKitMeta,
	profileMeta,
	unclaimedDjMeta,
	venueMeta
} from './meta';
import type { ShownPerformer } from './shown-performer';
import { ADDRESS } from '#lib/places.ts';

const SITE = 'https://localnetwork.test';

/** One of the site's cards, at `path`. */
const card = (path: string, alt: string) => ({ url: `${SITE}${path}`, alt, width: 2400, height: 1260 });

const SITE_CARD = card('/og/site.png', 'Local Network: find local DJs for your show');

/** A DJ's profile page, listed in search, and its profile record. */
const PROFILE = 'at://did:plc:neon/computer.localnetwork.profile/self';

const profilePage = () => profileMeta(SITE, { did: 'did:plc:neon', handle: 'neon.test' }, null, 'Neon Tide');

/** Neon Tide, a DJ from Berlin, as their cards read them. */
const dj: ShownPerformer = {
	ref: { kind: 'dj', did: 'did:plc:neon' },
	uri: PROFILE,
	cid: 'bafyprofile',
	repo: 'did:plc:neon',
	name: 'Neon Tide',
	kind: 'DJ',
	basics: { name: 'Neon Tide', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } },
	performer: { genres: ['techno'] },
	avatarUrl: '/media/did:plc:neon/bafyavatar'
};

const PATH = '/@neon.test';

describe('pageMeta', () => {
	it('makes its addresses absolute against the public URL, whatever host the request came in on', () => {
		expect(
			pageMeta(SITE, {
				title: 'Charts',
				description: 'Most played.',
				path: '/charts',
				image: { path: '/a.png', alt: 'A' }
			})
		).toEqual({
			title: 'Charts',
			description: 'Most played.',
			url: 'https://localnetwork.test/charts',
			type: 'website',
			image: { url: 'https://localnetwork.test/a.png', alt: 'A' }
		});
	});

	it('names a clip on this site at its absolute address and size, as a video page', () => {
		const meta = pageMeta(SITE, { title: 'T', description: 'D', path: '/tools/t', video: '/clips/t.mp4' });

		expect(meta.type).toBe('video.other');
		expect(meta.video).toEqual({ url: 'https://localnetwork.test/clips/t.mp4', width: 1200, height: 630 });
		// The site's card stays, as the clip's poster.
		expect(meta.image).toEqual(SITE_CARD);
		expect(pageMeta(SITE, { title: 'T', description: 'D', path: '/', video: '/t.mp4', type: 'profile' }).type).toBe(
			'profile'
		);
	});

	it("shows the site's card on a page without a picture of its own", () => {
		expect(pageMeta(SITE, { title: 'Charts', description: 'Most played.', path: '/charts' }).image).toEqual(SITE_CARD);
	});

	it('cuts a long description at a word, and flattens its whitespace', () => {
		const { description } = pageMeta(SITE, { title: 'T', description: `${'word '.repeat(60)}\n end`, path: '/' });

		expect(description.length).toBeLessThanOrEqual(200);
		expect(description).toMatch(/^word( word)+…$/);
		expect(pageMeta(SITE, { title: 'T', description: 'two\n\n  lines ', path: '/' }).description).toBe('two lines');
		// One word longer than the limit is cut where the limit falls.
		expect(pageMeta(SITE, { title: 'T', description: 'x'.repeat(300), path: '/' }).description).toBe(
			`${'x'.repeat(199)}…`
		);
	});
});

describe('profiles', () => {
	const account = { did: 'did:plc:neon', handle: 'neon.test' };

	const view = (
		record: { basics?: Partial<BasicsSection>; performer?: PerformerSection },
		avatarUrl: string | null = null
	): ProfileView => ({
		did: account.did,
		uri: PROFILE,
		cid: 'bafyprofile',
		record: { ...record, basics: { name: 'Neon', ...record.basics }, createdAt: '', updatedAt: '' },
		avatarUrl
	});

	it("lives at the account's handle and says what the performer does, or where they are", () => {
		expect(profileMeta(SITE, account, view({}, '/media/did:plc:neon/b'), 'Neon')).toEqual({
			title: 'Neon',
			description: 'Neon',
			url: 'https://localnetwork.test/@neon.test',
			type: 'profile',
			image: { url: 'https://localnetwork.test/media/did:plc:neon/b', alt: "Neon's picture" }
		});
		expect(profileMeta(SITE, account, view({ performer: { tagline: 'Rolling techno' } }), 'Neon').description).toBe(
			'Rolling techno'
		);
		expect(
			profileMeta(
				SITE,
				account,
				view({ basics: { location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } } }),
				'Neon'
			).description
		).toBe('Neon, Berlin, DE');
	});

	it("shows a DJ's card, named for the version of their profile, in place of their picture", () => {
		const berlinDj = view(
			{ basics: { location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } }, performer: {} },
			'/media/did:plc:neon/b'
		);

		expect(profileMeta(SITE, account, berlinDj, 'Neon').image).toEqual(
			card('/og/dj/did:plc:neon/bafyprofile.png', 'Neon, a DJ from Berlin')
		);
		// A name the cards' fonts can't draw keeps their picture.
		expect(
			profileMeta(SITE, account, { ...berlinDj, record: { ...berlinDj.record, basics: { name: 'نيون' } } }, 'نيون')
				.image
		).toEqual({
			url: 'https://localnetwork.test/media/did:plc:neon/b',
			alt: "نيون's picture"
		});
	});

	it("has only a name and the site's card for an account without a profile, at its DID when it has no handle", () => {
		expect(profileMeta(SITE, { did: 'did:plc:neon', handle: null }, null, '@neon.bsky.social')).toMatchObject({
			description: '@neon.bsky.social',
			url: 'https://localnetwork.test/@did:plc:neon',
			image: SITE_CARD
		});
	});
});

describe('performers', () => {
	const picture = { path: '/media/did:plc:neon/bafyavatar', alt: "نيون's picture" };

	it('says what the performer is on their card, and where only when they have a place', () => {
		expect(performerImage(dj)).toMatchObject({
			path: '/og/dj/did:plc:neon/bafyprofile.png',
			alt: 'Neon Tide, a DJ from Berlin'
		});
		expect(performerImage({ ...dj, basics: { name: 'Neon Tide' } })?.alt).toBe('Neon Tide, a DJ');
		// A kind in words is set in lower case, after an when it starts with a vowel.
		expect(performerImage({ ...dj, kind: 'Electronic duo' })?.alt).toBe('Neon Tide, an electronic duo from Berlin');

		const tracklist = { $type: 'blob' as const, ref: { $link: 'bafyreport' }, mimeType: 'application/json', size: 1 };

		const mixes = [
			{ title: 'Plain', url: 'https://mixes.test/plain' },
			{ title: 'Late Room', url: 'https://mixes.test/late', tracklist }
		];

		expect(performerImage({ ...dj, performer: { mixes } })?.alt).toBe(
			'Neon Tide, a DJ from Berlin, with the waveform of their latest mix'
		);
	});

	it("gives a name the cards' fonts can't draw no card, rather than one with no name on it", () => {
		const named = (name: string): ShownPerformer => ({ ...dj, name });

		// A right-to-left script, which Satori would set left to right (LOC-1549).
		expect(performerImage(named('نيون'))).toEqual(picture);
		expect(mixMeta(SITE, named('נאון'), PATH, { title: 'Late Room' }, 1, 3).image).toEqual(SITE_CARD);
		expect(artistMeta(SITE, 'نيون', '/artists/2a8e4f60-1c3b-4d7e-9a05-6b1f0c2d3e41', true).image).toEqual(SITE_CARD);
		// Some drawable letters or emoji are enough: the rest is left out of the card.
		expect(performerImage(named('Neon نيون'))?.path).toMatch(/\/og\/dj\//);

		for (const name of ['ネオン', 'Ñandú', 'Неон', 'Νέον', '네온', '🌊🌊']) {
			expect(performerImage(named(name))?.path).toMatch(/\/og\/dj\//);
		}
	});

	it("shows a press kit's card with its first press photo, or the performer's card", () => {
		const team = { name: 'Neon Tide', avatarUrl: dj.avatarUrl };

		const kit = (photo?: { alt: string }) => ({
			path: `${PATH}/press-kits/k1`,
			title: 'Bookings 2026',
			headline: 'Closing sets',
			published: { rkey: 'k1', cid: 'bafykit', photo }
		});

		expect(pressKitMeta(SITE, team, kit({ alt: 'Neon Tide behind the decks' }), dj)).toMatchObject({
			title: 'Neon Tide: Bookings 2026',
			description: "Neon Tide's press kit: Closing sets",
			url: 'https://localnetwork.test/@neon.test/press-kits/k1',
			image: card(
				'/og/press-kit/k1/bafykit.png',
				'Neon Tide, Closing sets, over their press photo: Neon Tide behind the decks'
			),
			noindex: false
		});
		expect(pressKitMeta(SITE, team, kit(), dj).image).toEqual(
			card('/og/dj/did:plc:neon/bafyprofile.png', 'Neon Tide, a DJ from Berlin')
		);
		expect(pressKitMeta(SITE, team, { ...kit({ alt: '' }), headline: undefined }, dj).image?.alt).toBe(
			'Neon Tide, over their press photo'
		);
		// Its editor, and a DJ without a profile, show their picture, and search engines leave the editor out.
		expect(pressKitMeta(SITE, team, { ...kit(), editing: true })).toMatchObject({
			image: { url: 'https://localnetwork.test/media/did:plc:neon/bafyavatar', alt: "Neon Tide's picture" },
			noindex: true
		});
	});

	it('names a mix by its performer and counts its tracks', () => {
		expect(mixMeta(SITE, dj, PATH, { title: 'Late Room' }, 2, 31)).toEqual({
			title: 'Late Room by Neon Tide',
			description: 'The tracklist of Late Room by Neon Tide: 31 tracks, when each plays, and how they were mixed.',
			url: 'https://localnetwork.test/@neon.test/mixes/2',
			type: 'music.song',
			image: card(
				'/og/dj/did:plc:neon/mixes/2/bafyprofile.png',
				"Late Room by Neon Tide, 31 tracks, with the mix's waveform"
			)
		});
	});
});

describe('unclaimed DJs', () => {
	const ada = {
		rkey: '3kada',
		cid: 'bafyada',
		name: 'DJ Ada',
		links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' }]
	};

	it('shows their card, saying where to find them when there are links, and keeps them out of search', () => {
		expect(unclaimedDjMeta(SITE, ada, '/dj/3kada/dj-ada')).toMatchObject({
			title: 'DJ Ada',
			url: 'https://localnetwork.test/dj/3kada/dj-ada',
			image: card(
				'/og/unclaimed-dj/3kada/bafyada.png',
				'DJ Ada, a DJ not on Local Network yet, and where to find them'
			),
			noindex: true
		});
		expect(unclaimedDjMeta(SITE, { ...ada, links: [] }, '/dj/3kada/dj-ada').image?.alt).toBe(
			'DJ Ada, a DJ not on Local Network yet'
		);
		expect(unclaimedDjMeta(SITE, { ...ada, name: 'نيون' }, '/dj/3kada').image).toEqual(SITE_CARD);
	});
});

describe('venues, parties and events', () => {
	const tresor = {
		skey: '3lfv',
		name: 'Tresor',
		address: { street: 'Köpenicker Str. 70', locality: 'Berlin', country: 'DE' }
	};

	const opening: ListedEvent = {
		kind: 'event',
		uri: 'at://did:plc:root/computer.localnetwork.event/3lfe',
		href: '/party/3lfp/3lfe/winter-opening',
		name: 'Winter Opening',
		startsAt: '2026-12-05T23:00:00+01:00',
		status: EVENT_STATUS.scheduled,
		party: { name: 'Night Shift', href: '/party/3lfp/night-shift' },
		venue: { name: 'Tresor', href: '/venue/3lfv/tresor' },
		confirmed: true
	};

	const nightShift = {
		skey: '3lfp',
		basics: { name: 'Night Shift', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } },
		avatarUrl: '/media/did:plc:root/bafyflyer',
		publishedAt: '2026-11-01T00:00:00Z'
	};

	const winter: EventPageView = {
		name: 'Winter Opening',
		startsAt: '2026-12-05T23:00:00+01:00',
		status: EVENT_STATUS.scheduled,
		rkey: '3lfe',
		audience: 'public',
		venue: { space: 'at://did:plc:root/space/3lfv', skey: '3lfv', name: 'Tresor', locality: 'Berlin', country: 'DE' },
		timeZone: 'Europe/Berlin',
		confirmed: true,
		neverConfirmed: false,
		lineup: ['Crew', '@dj.test', 'DJ Ada', 'Kiln'].map((name) => ({ name, href: null, value: name })),
		media: []
	};

	it("shows a venue's card, with its address and whether it has nights coming up", () => {
		const meta = venueMeta(SITE, tresor, [opening], '/venue/3lfv/tresor');

		expect(meta).toMatchObject({
			title: 'Tresor',
			description: 'Tresor in Berlin, DE: upcoming events on Local Network.'
		});
		expect(meta.image?.url).toMatch(/^https:\/\/localnetwork\.test\/og\/venue\/3lfv\/[0-9a-f]{24}\.png$/);
		expect(meta.image?.alt).toBe('Tresor, a venue at Köpenicker Str. 70, Berlin, DE, with its next nights');
		expect(venueMeta(SITE, tresor, [], '/venue/3lfv/tresor').image?.alt).toBe(
			'Tresor, a venue at Köpenicker Str. 70, Berlin, DE'
		);
		expect(venueMeta(SITE, { ...tresor, name: 'نيون' }, [], '/venue/3lfv').image).toEqual(SITE_CARD);
	});

	it("shows a published party's card, and a draft's or an undrawable name's picture", () => {
		const meta = partyMeta(SITE, nightShift, [], '/party/3lfp/night-shift');

		expect(meta).toMatchObject({ description: 'Night Shift, a party on Local Network.', noindex: false });
		expect(meta.image?.url).toMatch(/^https:\/\/localnetwork\.test\/og\/party\/3lfp\/[0-9a-f]{24}\.png$/);
		expect(meta.image?.alt).toBe('Night Shift, a party in Berlin, DE');

		const picture = { url: `${SITE}/media/did:plc:root/bafyflyer`, alt: 'Night Shift' };

		expect(partyMeta(SITE, { ...nightShift, publishedAt: null }, [], '/party/3lfp')).toMatchObject({
			image: picture,
			noindex: true
		});
		expect(
			partyMeta(SITE, { ...nightShift, basics: { name: 'نيون' }, avatarUrl: null }, [], '/party/3lfp').image
		).toEqual(SITE_CARD);
	});

	it("shows a listed event's card, naming the first of its lineup, and keeps a private one or a draft to the site's", () => {
		const meta = eventMeta(SITE, nightShift, winter, { path: '/party/3lfp/3lfe/winter-opening', isListed: true });

		expect(meta).toMatchObject({ description: 'Winter Opening, a night by Night Shift.', noindex: false });
		expect(meta.image?.url).toMatch(/^https:\/\/localnetwork\.test\/og\/party\/3lfp\/3lfe\/[0-9a-f]{24}\.png$/);
		expect(meta.image?.alt).toBe(
			'Winter Opening by Night Shift, Sat 5 Dec at Tresor, Berlin, with Crew, @dj.test, and 2 more'
		);

		const alt = (event: Partial<EventPageView>) =>
			eventMeta(SITE, nightShift, { ...winter, ...event }, { path: '/', isListed: true }).image?.alt;

		expect(alt({ lineup: winter.lineup.slice(0, 2), venue: null, status: EVENT_STATUS.cancelled })).toBe(
			'Winter Opening by Night Shift, cancelled, Sat 5 Dec, with Crew and @dj.test'
		);
		expect(alt({ lineup: [] })).toBe('Winter Opening by Night Shift, Sat 5 Dec at Tresor, Berlin');
		expect(eventMeta(SITE, nightShift, winter, { path: '/', isListed: false })).toMatchObject({
			image: SITE_CARD,
			noindex: true
		});
		expect(eventMeta(SITE, nightShift, { ...winter, name: 'نيون' }, { path: '/', isListed: true }).image).toEqual(
			SITE_CARD
		);
	});
});

describe('artists', () => {
	it("names the artist when the directory knows them, and the page's canonical address either way", () => {
		const mbid = '2a8e4f60-1c3b-4d7e-9a05-6b1f0c2d3e41';

		expect(artistMeta(SITE, 'Ferrule', `/artists/${mbid}`, true)).toEqual({
			title: 'Ferrule',
			description: "Which Local Network DJs played Ferrule's tracks, and where.",
			url: `https://localnetwork.test/artists/${mbid}`,
			type: 'website',
			image: card(`/og/artist/${mbid}.png`, 'Ferrule: played by Local Network DJs, with their most played tracks'),
			noindex: false
		});
		expect(artistMeta(SITE, null, `/artists/${mbid}`, false)).toMatchObject({
			title: 'Artist',
			description: "Which Local Network DJs played this artist's tracks, and where.",
			image: SITE_CARD
		});
		// An artist credited only by name has no card of their own.
		expect(artistMeta(SITE, 'Ferrule', '/artists/name/Ferrule', true).image).toEqual(SITE_CARD);
		// Nor does a page outside /artists/, even one whose address ends in an MBID.
		expect(artistMeta(SITE, 'Ferrule', `/setlist/${mbid}`, true).image).toEqual(SITE_CARD);
	});

	it('keeps an artist no set credits out of search, since anything typed into the address names it', () => {
		expect(artistMeta(SITE, 'cheap pills here', '/artists/name/cheap%20pills%20here', false).noindex).toBe(true);
	});
});

it('gives each list page its own card, which says what it lists, and no loop before one is made', async () => {
	const app = { clips: { stored: async () => false } };

	expect(
		pageMeta(SITE, {
			title: 'Charts',
			description: 'Most played.',
			path: '/charts',
			...(await listPreview(app, 'charts'))
		})
	).toMatchObject({
		image: card('/og/list/charts.png', 'The tracks Local Network DJs played most in the last 30 days'),
		type: 'website'
	});
	expect((await listPreview(app, 'shows')).image).toEqual({
		path: '/og/list/shows.png',
		alt: 'The next shows on Local Network',
		width: 2400,
		height: 1260
	});
});

describe('listed', () => {
	const records = { canonical: [PROFILE], alternate: [], author: ['at://did:plc:dj'] };

	const thing = () => ({ '@type': 'Thing', name: 'x' });

	/** A crawler's locals, with `flags`, and no clips made. */
	const crawled = (flags = flagsOff): Parameters<typeof listed>[0] => ({
		flags,
		app: { clips: { stored: async () => false } }
	});

	it("sets a listed page's at-tags and structured data aside for the head, and leaves its metadata as it was", async () => {
		const locals = crawled();
		const meta = profilePage();

		expect(await listed(locals, meta, { records: () => records, jsonLd: thing })).toBe(meta);
		expect(locals.crawlerHead).toBe(
			`<meta name="at:canonical" content="${PROFILE}" /><meta name="at:author" content="at://did:plc:dj" />` +
				'<script type="application/ld+json">{"@context":"https://schema.org","@type":"Thing","name":"x"}</script>'
		);

		// A page with nothing to say gets nothing.
		const plain = crawled();
		await listed(plain, meta, { jsonLd: null });
		expect(plain.crawlerHead ?? '').toBe('');
	});

	it('leaves a page kept out of search as it was, without even looking its records up', async () => {
		const locals = crawled();
		const hidden = { ...profilePage(), noindex: true };

		const lookUp = () => {
			throw new Error('looked up');
		};

		expect(await listed(locals, hidden, { records: lookUp, jsonLd: thing })).toBe(hidden);
		expect(locals.crawlerHead).toBeUndefined();
	});

	it("shows the site's card in place of a drawn one while pauseOgCards is on, and keeps a page's own picture", async () => {
		const paused = { ...flagsOff, pauseOgCards: true };

		const avatar = profileMeta(
			SITE,
			{ did: 'did:plc:neon', handle: 'neon.test' },
			{
				did: 'did:plc:neon',
				uri: PROFILE,
				cid: 'bafyprofile',
				record: { basics: { name: 'Neon' }, createdAt: '', updatedAt: '' },
				avatarUrl: '/media/a'
			},
			'Neon'
		);

		const drawn = mixMeta(SITE, dj, PATH, { title: 'Late Room' }, 1, 3);

		expect((await listed(crawled(paused), drawn, {})).image).toEqual(SITE_CARD);
		expect(await listed(crawled(paused), avatar, {})).toEqual(avatar);
		expect((await listed(crawled(), drawn, {})).image?.url).toMatch(/\/og\/dj\//);
	});
});
