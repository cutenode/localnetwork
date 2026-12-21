import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAVE_MAX_BYTES, SAVE_TOO_LARGE } from '#lib/events.ts';
import { IdentityResolver } from '../atproto/identity';
import { silentLogger } from '../logger';
import { ZoneChangeError } from '../services/events';
import { unclaimedDjUri } from '../services/unclaimed-djs';
import { createTestServices, ROOT } from '../testing/core';
import { pngBytes } from '../testing/images';
import { oversizedPost } from '../testing/oversized';
import { eventValues, parseEventForm, readEventForm, zoneChoice } from './event';

const UNCLAIMED = 'https://localnetwork.test/dj/abcdefghijklm';

const formOf = (entries: [string, string | File][]) => {
	const form = new FormData();

	for (const [name, value] of entries) form.append(name, value);

	return form;
};

describe('parseEventForm', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	// Neither form names anyone by handle, so nothing is resolved.
	const app = () => ({
		...t,
		identity: new IdentityResolver({ plcUrl: 'https://plc.test', allowPrivateNetwork: false, logger: silentLogger })
	});

	beforeEach(async () => {
		t = await createTestServices();
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('skips a lineup row sent as a file, and reads a set time sent as a file as none', async () => {
		const form = formOf([
			['name', 'Winter Opening'],
			['performer', new File(['x'], 'performer.txt')],
			['setStart', '23:00'],
			['setEnd', '01:00'],
			['performer', UNCLAIMED],
			['setStart', new File(['x'], 'start.txt')],
			['setEnd', '']
		]);

		expect((await parseEventForm(app(), form)).lineup).toEqual([
			{ performer: unclaimedDjUri(ROOT, UNCLAIMED), start: undefined, end: undefined }
		]);
	});

	it('reads the card colors the owner picked', async () => {
		const picked = formOf([
			['name', 'Winter Opening'],
			['cardColors', 'own'],
			['cardBackground', '#14213D'],
			['cardAccent', '#fca311']
		]);

		expect((await parseEventForm(app(), picked)).cardColors).toEqual({ background: '#14213d', accent: '#fca311' });
		expect((await parseEventForm(app(), formOf([['name', 'Winter Opening']]))).cardColors).toBeUndefined();
	});

	it('lets a lookup that fails for another reason than a missing act fail the save', async () => {
		vi.spyOn(t.performerRegistry, 'byKey').mockRejectedValue(new Error('index unreachable'));

		const form = formOf([
			['name', 'Winter Opening'],
			['performer', 'https://localnetwork.test/act/3neon/neon-tide']
		]);

		await expect(parseEventForm(app(), form)).rejects.toThrow('index unreachable');
	});

	describe('images', () => {
		const png = (name: string, width = 1080, height = 1350) =>
			new File([pngBytes(width, height, name)], name, { type: 'image/png' });

		/** One image row: a new file or a kept CID, with its role and alt text. */
		const row = (image: File | string, role: string, alt: string): [string, string | File][] => [
			['mediaCid', image instanceof File ? '' : image],
			['mediaFile', image instanceof File ? image : ''],
			['mediaRole', role],
			['mediaAlt', alt]
		];

		const parsed = async (...entries: [string, string | File][]) =>
			(await parseEventForm(app(), formOf([['name', 'Winter Opening'], ...entries]))).media;

		it('reads each row as a kept image or a sized upload, a decorative one without alt, and skips empty rows', async () => {
			const gif = new File([Buffer.from('GIF89a'), new Uint8Array([20, 0, 10, 0])], 'loop.gif', { type: 'image/gif' });

			expect(
				await parsed(
					...row('bafykept', 'header', ' The room '),
					...row(new File([], ''), 'flyer', ''),
					...row(png('flyer.png'), 'flyer', 'The flyer'),
					...row(gif, 'poster', 'Ignored, since it is decorative'),
					['mediaDecorative', '3']
				)
			).toEqual([
				{ role: 'header', alt: 'The room', keep: 'bafykept' },
				{
					role: 'flyer',
					alt: 'The flyer',
					upload: { bytes: expect.any(Uint8Array), mimeType: 'image/png', width: 1080, height: 1350 }
				},
				// A role this app doesn't give reads as a flyer.
				{ role: 'flyer', upload: { bytes: expect.any(Uint8Array), mimeType: 'image/gif', width: 20, height: 10 } }
			]);
			expect(await parseEventForm(app(), formOf([['name', 'Winter Opening']]))).toMatchObject({ media: [] });
		});

		it('refuses an image without alt text, a 17th, a file over 10 MB, another type, and bytes that are not its type', async () => {
			const refusal = (...entries: [string, string | File][]) => parsed(...entries).catch((cause: unknown) => cause);

			expect(await refusal(...row('bafykept', 'flyer', ''))).toMatchObject({
				message: 'Describe the image, or mark it decorative',
				field: 'mediaAlt',
				row: 0
			});
			expect(
				await refusal(...Array.from({ length: 17 }, (_, index) => row(`bafy${index}`, 'flyer', 'A flyer')).flat())
			).toMatchObject({ message: 'An event can have up to 16 images', row: 16 });
			expect(
				await refusal(
					...row(new File([new Uint8Array(10_000_001)], 'huge.png', { type: 'image/png' }), 'flyer', 'Huge')
				)
			).toMatchObject({ message: 'huge.png is over 10 MB' });
			expect(
				await refusal(...row(new File(['<svg/>'], 'flyer.svg', { type: 'image/svg+xml' }), 'flyer', 'Flyer'))
			).toMatchObject({ message: "flyer.svg isn't a PNG, JPEG, WebP or GIF image" });
			expect(
				await refusal(...row(new File(['not a png'], 'fake.png', { type: 'image/png' }), 'flyer', 'Fake'))
			).toMatchObject({ message: "fake.png isn't the image type it claims to be" });
		});
	});
});

describe('readEventForm', () => {
	it("refuses a body over the server's limit with the reason, and reads one under it", async () => {
		expect(await readEventForm(oversizedPost('/party/3k/new?/save'), silentLogger)).toMatchObject({
			status: 413,
			data: { error: SAVE_TOO_LARGE, reauth: false }
		});

		const form = await readEventForm(
			new Request('https://localnetwork.test/', { method: 'POST', body: formOf([['name', 'Winter']]) }),
			silentLogger
		);

		expect(form instanceof FormData && form.get('name')).toBe('Winter');
	});

	it('leaves any other failure to read the body as the error it is', async () => {
		const broken = new Request('https://localnetwork.test/', {
			method: 'POST',
			body: 'name=Winter',
			headers: { 'content-type': 'text/plain' }
		});

		await expect(readEventForm(broken, silentLogger)).rejects.toThrow(TypeError);
	});

	it("matches the limit the server runs with (apps/web/Dockerfile's BODY_SIZE_LIMIT, in 1024s)", () => {
		expect(readFileSync('Dockerfile', 'utf8')).toContain(`BODY_SIZE_LIMIT=${SAVE_MAX_BYTES / 1024 / 1024}M`);
	});
});

describe('eventValues', () => {
	it('leaves out what a draft has not filled in, and reads an audience it does not know as private', () => {
		const at = '2026-11-01T10:00:00.000Z';

		const draft = {
			name: 'Untitled',
			status: 'scheduled',
			audience: 'friends',
			createdBy: ROOT,
			createdAt: at,
			updatedAt: at
		};

		expect(eventValues(draft)).toEqual({
			name: 'Untitled',
			description: '',
			date: '',
			start: '',
			end: '',
			timeZone: '',
			tickets: '',
			audience: 'private'
		});
	});
});

describe('zoneChoice', () => {
	const choice = (instant: string) =>
		zoneChoice(
			new ZoneChangeError('Europe/Berlin', 'America/New_York', { clock: '2026-12-05T23:00:00-05:00', instant }),
			false
		).question;

	it('says nothing of the day when the same moment falls on the same day', () => {
		expect(choice('2026-12-05T17:00:00-05:00')).toBe(
			'The times move to America/New_York. Keep 23:00 on its clock (23:00 New York), or keep the same moment (17:00 New York)?'
		);
	});

	it('says when the same moment falls the day before', () => {
		expect(choice('2026-12-04T22:00:00-05:00')).toContain('(22:00 New York the day before)');
	});
});
