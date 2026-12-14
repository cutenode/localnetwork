import { MIX_REPORT_MAX_BYTES, type MixReport } from '#lib/mix/report.ts';
import { parseMixReportText } from '#lib/mix/schema.ts';
import type { BlobRefJson } from '#lib/types.ts';
import { type Core, UserError } from '../core';

const CID = /^[a-z2-7]{20,100}$/;

/** Parsed reports kept in memory: blobs are immutable, so a CID's report never changes. */
const CACHE_SIZE = 64;

/**
 * Mix tracklists: locallibrary mix reports attached to a performer's mixes, in the repo of the record the mix is in,
 * the DJ's own.
 */
export class TracklistService {
	private readonly cache = new Map<string, MixReport>();

	constructor(private readonly core: Core) {}

	private remember(cid: string, report: MixReport): MixReport {
		this.cache.set(cid, report);

		if (this.cache.size > CACHE_SIZE) this.cache.delete(this.cache.keys().next().value!);

		return report;
	}

	private parse(cid: string, bytes: Uint8Array): MixReport {
		const result = parseMixReportText(bytes);

		if (!result.ok) {
			this.core.logger.warn('stored tracklist does not validate', { cid, error: result.error });
			throw new UserError('This tracklist could not be read.', 502);
		}

		return this.remember(cid, result.report);
	}

	/** A tracklist, from `repo`: the DJ's whose profile the mix is in. */
	async published(ref: BlobRefJson, repo: string): Promise<MixReport> {
		const cid = ref.ref.$link;

		if (!CID.test(cid)) throw new UserError('Not a tracklist', 404);
		const cached = this.cache.get(cid);

		if (cached) return cached;

		if (!this.core.fetchBlob) throw new UserError('Tracklists are unavailable.', 503);
		let bytes: Uint8Array;

		try {
			({ bytes } = await this.core.fetchBlob(repo, cid, MIX_REPORT_MAX_BYTES));
		} catch (error) {
			this.core.logger.warn('could not fetch tracklist', { err: error, cid });
			throw new UserError('This tracklist could not be fetched right now.', 502);
		}

		return this.parse(cid, bytes);
	}
}
