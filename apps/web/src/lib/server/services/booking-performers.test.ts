import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ProfileView } from '#lib/types.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { NotFoundError } from '../core';
import { createTestServices, ROOT } from '../testing/core';
import { BookingPerformers, profileDid, takesInquiries } from './booking-performers';

it("reads the DJ out of a profile's URI, and nothing out of any other", () => {
	expect(profileDid('at://did:plc:neon/computer.localnetwork.profile/self')).toBe('did:plc:neon');
	expect(profileDid('at://did:plc:root/computer.localnetwork.listing/3kact')).toBeNull();
	expect(profileDid('at://did:plc:neon/computer.localnetwork.profile/other')).toBeNull();
	expect(profileDid('at://neon.test/computer.localnetwork.profile/self')).toBeNull();
	expect(profileDid('not a uri')).toBeNull();
});

it('takes inquiries only for a listed DJ with the performer section on who turned on Take inquiries', () => {
	const listing = {
		uri: 'at://did:plc:root/computer.localnetwork.listing.profile/did:plc:neon',
		cid: 'bafy',
		createdAt: ''
	};

	const dj = (record: Partial<ProfileView['record']>): ProfileView => ({
		did: 'did:plc:neon',
		uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
		cid: 'bafy',
		record: { basics: { name: 'Neon' }, createdAt: '', updatedAt: '', ...record },
		avatarUrl: null
	});

	expect(takesInquiries(listing, dj({ performer: {}, takesInquiries: true }))).toBe(true);
	expect(takesInquiries(listing, dj({ performer: {} }))).toBe(false);
	expect(takesInquiries(listing, dj({ performer: {}, takesInquiries: false }))).toBe(false);
	expect(takesInquiries(listing, dj({ takesInquiries: true }))).toBe(false);
	expect(takesInquiries(null, dj({ performer: {}, takesInquiries: true }))).toBe(false);
	expect(takesInquiries(listing, null)).toBe(false);
});

describe('BookingPerformers', () => {
	const ADMIN = 'did:plc:admin';

	const BO = 'did:plc:bo';

	let t: Awaited<ReturnType<typeof createTestServices>>;

	let performers: BookingPerformers;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN] });
		performers = new BookingPerformers(t.core, t.performerRegistry, t.profiles, t.djListings);
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it('refuses an inquiry to an unclaimed DJ, an act, or a URI that names no performer, and finds nobody to answer one', async () => {
		const unclaimed = performerUri(ROOT, { kind: 'unclaimed', rkey: '3kdj222222222' });
		const act = performerUri(ROOT, { kind: 'act', skey: '3kact22222222' });

		for (const uri of [unclaimed, act, 'not a uri'])
			await expect(performers.forInquiry(uri, BO)).rejects.toThrow(
				new NotFoundError('That performer is not available')
			);
		expect(await performers.answerers('not a uri')).toEqual([]);
	});
});
