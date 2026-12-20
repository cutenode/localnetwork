import sharp from 'sharp';
import { render } from 'svelte/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_TYPES } from '../images';
import { silentLogger } from '../logger';
import CardWaveform from '#lib/og/cards/CardWaveform.svelte';
import { EVENT_STATUS } from '#lib/shows.ts';
import type { ShowView } from '#lib/types.ts';
import { coverPixels } from '#lib/og/cover-pixels.ts';
import { cardImage, coverImage, inTime, nextGig, performerCard, WAIT_MS } from './cards';
import type { Drawing } from './serve';

const size = { width: 120, height: 63, accept: PHOTO_TYPES };

const picture = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: '#3987e5' } });

describe("a record's generated cover", () => {
	it('is a PNG data URL of the pixels the site draws for it', async () => {
		const drawn = await coverImage('3lfvenuekey', 60, 40);

		expect(drawn).toMatch(/^data:image\/png;base64,/);

		const { data, info } = await sharp(Buffer.from(drawn.split(',')[1], 'base64'))
			.ensureAlpha()
			.raw()
			.toBuffer({ resolveWithObject: true });

		const expected = coverPixels('3lfvenuekey', 60, 40);

		expect([info.width, info.height]).toEqual([expected.width, expected.height]);
		expect(new Uint8ClampedArray(data)).toEqual(expected.data);
	});
});

describe("a card's picture", () => {
	it('is a JPEG data URL at twice the size the card lays it out, whatever type it was', async () => {
		const webp = await picture(400, 300).webp().toBuffer();
		const drawn = await cardImage(webp, size, silentLogger);

		expect(drawn).toMatch(/^data:image\/jpeg;base64,/);
		const { width, height } = await sharp(Buffer.from(drawn!.split(',')[1], 'base64')).metadata();

		expect({ width, height }).toEqual({ width: 240, height: 126 });
	});

	it('keeps what draws the eye when it crops, not the middle', async () => {
		// A gray photo with a bright, colorful subject at its right edge, cropped to a square.
		const subject = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#e8b090' } })
			.png()
			.toBuffer();

		const wide = await picture(400, 100)
			.composite([{ input: subject, left: 300, top: 0 }])
			.png()
			.toBuffer();

		const drawn = await cardImage(wide, { width: 50, height: 50, accept: PHOTO_TYPES }, silentLogger);
		const { dominant } = await sharp(Buffer.from(drawn!.split(',')[1], 'base64')).stats();

		expect(dominant.r).toBeGreaterThan(200);
	});

	it("is left out when it's a type the lexicon doesn't accept, whatever it was stored as", async () => {
		const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"/>');

		expect(await cardImage(svg, size, silentLogger)).toBeNull();
		expect(await cardImage(await picture(40, 30).tiff().toBuffer(), size, silentLogger)).toBeNull();
		expect(await cardImage(new TextEncoder().encode('not a picture'), size, silentLogger)).toBeNull();
	});

	it('is left out over 40 megapixels, before it is decoded', async () => {
		const huge = await picture(6400, 6400).png({ compressionLevel: 9 }).toBuffer();

		expect(await cardImage(huge, size, silentLogger)).toBeNull();
		expect(await cardImage(await picture(6000, 6000).png().toBuffer(), size, silentLogger)).not.toBeNull();
	});
});

describe('a stored picture', () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it('is what loaded, and leaves the drawing whole', async () => {
		const drawing: Drawing = { partial: false };

		expect(await inTime(async () => 'picture', drawing, silentLogger)).toBe('picture');
		expect(drawing.partial).toBe(false);
	});

	it("is left out when it doesn't load, and the drawing is partial", async () => {
		const drawing: Drawing = { partial: false };

		const failing = async () => {
			throw new Error('getBlob: HTTP 502');
		};

		expect(await inTime(failing, drawing, silentLogger)).toBeNull();
		expect(drawing.partial).toBe(true);
	});

	it('is left out once it takes longer than a card waits, and the drawing is partial', async () => {
		vi.useFakeTimers();
		const drawing: Drawing = { partial: false };
		const loaded = inTime(() => new Promise<string>(() => {}), drawing, silentLogger);

		await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
		expect(drawing.partial).toBe(false);
		await vi.advanceTimersByTimeAsync(1);
		expect(await loaded).toBeNull();
		expect(drawing.partial).toBe(true);
	});
});

describe("a performer's card", () => {
	it('names no city or genres for a performer who gave none', () => {
		const bare = {
			ref: { kind: 'dj' as const, did: 'did:plc:neon' },
			uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
			cid: 'bafyprofile',
			repo: 'did:plc:neon',
			name: 'Neon',
			kind: 'DJ',
			basics: { name: 'Neon' },
			performer: {},
			avatarUrl: null
		};

		expect(performerCard(bare, null)).toEqual({ name: 'Neon', kind: 'DJ', city: '', tags: [], avatar: null });
	});
});

describe("a DJ's next gig", () => {
	const show = (event: Partial<ShowView['event']>): ShowView => ({
		uri: 'at://did:plc:neon/computer.localnetwork.show/3kshow',
		cid: 'bafyshow',
		did: 'did:plc:neon',
		rkey: '3kshow',
		record: { performer: 'at://root/dj', event: { uri: 'at://event', cid: 'bafyevent' }, createdAt: '' },
		event: {
			name: 'Tidal Hours',
			startsAt: '2026-11-14T23:00:00+01:00',
			venue: 'Halle Nord',
			location: { city: 'Berlin', country: 'DE', latE6: 0, lngE6: 0 },
			...event
		},
		performer: { uri: 'at://root/dj', kind: 'dj', name: 'Neon Tide', href: '/@neon.test', avatarUrl: null }
	});

	it("is the first that isn't cancelled, on the venue's night, with its name, venue and city", () => {
		const cancelled = show({ name: 'Called off', status: EVENT_STATUS.cancelled });

		expect(nextGig([cancelled, show({}), show({ name: 'Later' })])).toEqual({
			night: 'Sat 14 Nov',
			place: 'Tidal Hours · Halle Nord, Berlin'
		});
	});

	it('names the city alone without a venue, and is null without a gig', () => {
		expect(nextGig([show({ venue: undefined, startsAt: '2026-11-15T01:00:00-05:00' })])).toEqual({
			night: 'Sun 15 Nov',
			place: 'Tidal Hours · Berlin'
		});
		expect(nextGig([show({ status: EVENT_STATUS.cancelled })])).toBeNull();
		expect(nextGig([])).toBeNull();
	});
});

describe("a card's waveform", () => {
	/** The columns CardWaveform draws for a waveform `columns` wide, each band's value `at` each column. */
	const drawn = (columns: number, at: (column: number) => number) => {
		const band = Array.from({ length: columns }, (_, column) => at(column));
		const { body } = render(CardWaveform, { props: { waveform: { low: band, mid: band, high: band }, height: 88 } });

		return { width: Number(/viewBox="0 0 (\d+) /.exec(body)?.[1]), body };
	};

	it('draws a waveform narrower than the card a column each, as it is', () => {
		const { width, body } = drawn(10, (column) => column * 20);

		expect(width).toBe(10);
		// The ninth column at 180 of 255, a bar it would lose to a louder neighbor in a resampled one.
		expect(body).toContain('M8 ');
	});

	it('takes the loudest of each pair of a wider one, so a lone peak survives', () => {
		const quiet = drawn(1056, () => 0).body;
		const { width, body } = drawn(1056, (column) => (column === 801 ? 255 : 0));

		expect(width).toBe(528);
		expect(quiet).not.toContain('M400 ');
		expect(body).toContain('M400 ');
	});

	it('draws nothing without columns', () => {
		expect(drawn(0, () => 0).body).not.toContain('<svg');
	});
});
