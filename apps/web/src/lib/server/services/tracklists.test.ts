import type { JsonObject } from '@atproto/lex-json';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MixReport } from '#lib/mix/report.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import type { BlobRefJson } from '#lib/types.ts';
import type { Core } from '../core';
import { createTestServices } from '../testing/core';
import { TracklistService } from './tracklists';

const DJ = 'did:plc:dj';

const titled = (title: string): MixReport => ({ ...sampleReport, mix: { ...sampleReport.mix, title } });

const notFetched = { status: 502, message: 'This tracklist could not be fetched right now.' };

describe('TracklistService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices();
	});
	afterEach(async () => {
		await t.db.destroy();
	});

	const tracklists = (overrides: Partial<Core> = {}) => new TracklistService({ ...t.core, ...overrides });

	/** Uploads `value` as JSON to `did`'s repo, as a tracklist blob. */
	const upload = async (value: MixReport | JsonObject, did = DJ): Promise<BlobRefJson> =>
		t.net.client(did).uploadBlob(new TextEncoder().encode(JSON.stringify(value)), 'application/json');

	const forget = (ref: BlobRefJson) => t.net.blobs.delete(ref.ref.$link);

	describe('published', () => {
		it("reads a tracklist from the DJ's repo once, then from memory", async () => {
			const service = tracklists();
			const ref = await upload(titled('Warehouse'));

			expect((await service.published(ref, DJ)).mix.title).toBe('Warehouse');
			forget(ref);
			expect((await service.published(ref, DJ)).mix.title).toBe('Warehouse');
			await expect(tracklists().published(ref, DJ)).rejects.toMatchObject(notFetched);
		});

		it("reads a tracklist from the repo it's asked of, where the DJ's profile uploaded it", async () => {
			const ref = await upload(titled('Basement'), DJ);
			const asked: string[] = [];

			const service = tracklists({
				fetchBlob: async (did, cid, maxBytes) => {
					asked.push(did);

					return t.core.fetchBlob!(did, cid, maxBytes);
				}
			});

			expect((await service.published(ref, DJ)).mix.title).toBe('Basement');
			expect(asked).toEqual([DJ]);
		});

		it('keeps only the 64 latest tracklists in memory', async () => {
			const service = tracklists();
			const refs = await Promise.all(Array.from({ length: 65 }, (_, i) => upload(titled(`Mix ${i}`))));

			for (const ref of refs) await service.published(ref, DJ);
			refs.forEach(forget);
			expect((await service.published(refs[1], DJ)).mix.title).toBe('Mix 1');
			await expect(service.published(refs[0], DJ)).rejects.toMatchObject(notFetched);
		});

		it("refuses a ref that isn't a CID, and says when tracklists can't be fetched or read", async () => {
			const ref = await upload(titled('Warehouse'));
			const broken = await upload({ format: 'nope' });

			await expect(tracklists().published({ ...ref, ref: { $link: '../etc/passwd' } }, DJ)).rejects.toMatchObject({
				status: 404,
				message: 'Not a tracklist'
			});
			await expect(tracklists({ fetchBlob: undefined }).published(ref, DJ)).rejects.toMatchObject({
				status: 503,
				message: 'Tracklists are unavailable.'
			});
			await expect(tracklists().published(broken, DJ)).rejects.toMatchObject({
				status: 502,
				message: 'This tracklist could not be read.'
			});
		});
	});
});
