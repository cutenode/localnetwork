import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_TYPES } from '../images';
import { silentLogger } from '../logger';
import { cardImage, performerCard, PICTURE_WAIT_MS, storedPicture } from './cards';
import type { Drawing } from './serve';

const size = { width: 120, height: 63, accept: PHOTO_TYPES };

const picture = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: '#3987e5' } });

describe("a card's picture", () => {
	it('is a JPEG data URL at twice the size the card lays it out, whatever type it was', async () => {
		const webp = await picture(400, 300).webp().toBuffer();
		const drawn = await cardImage(webp, size, silentLogger);

		expect(drawn).toMatch(/^data:image\/jpeg;base64,/);
		const { width, height } = await sharp(Buffer.from(drawn!.split(',')[1], 'base64')).metadata();

		expect({ width, height }).toEqual({ width: 240, height: 126 });
	});

	it('keeps what draws the eye when it crops, not the middle', async () => {
		// A grey photo with a bright, colourful subject at its right edge, cropped to a square.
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

		expect(await storedPicture(async () => 'picture', drawing, silentLogger)).toBe('picture');
		expect(drawing.partial).toBe(false);
	});

	it("is left out when it doesn't load, and the drawing is partial", async () => {
		const drawing: Drawing = { partial: false };

		const failing = async () => {
			throw new Error('getBlob: HTTP 502');
		};

		expect(await storedPicture(failing, drawing, silentLogger)).toBeNull();
		expect(drawing.partial).toBe(true);
	});

	it('is left out once it takes longer than a card waits, and the drawing is partial', async () => {
		vi.useFakeTimers();
		const drawing: Drawing = { partial: false };
		const loaded = storedPicture(() => new Promise<string>(() => {}), drawing, silentLogger);

		await vi.advanceTimersByTimeAsync(PICTURE_WAIT_MS - 1);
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

		expect(performerCard(bare, null)).toEqual({ name: 'Neon', kind: 'DJ', city: '', genres: [], avatar: null });
	});
});
