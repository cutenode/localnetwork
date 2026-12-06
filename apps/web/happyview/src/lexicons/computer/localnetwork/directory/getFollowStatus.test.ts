import { beforeEach, describe, expect, it, test } from 'internal.test';
import { deliver, partyListing, ROOT } from '../../../../lib/record-testing';

const QUERY = 'computer.localnetwork.directory.getFollowStatus';

const FOLLOW = 'computer.localnetwork.follow';

const LISTING = 'computer.localnetwork.listing';

const PARTY = `at://${ROOT}/${LISTING}/3lbx2kq7aaa2c`;

const OTHER = `at://${ROOT}/${LISTING}/3lbx2kq7bbb2c`;

/** `did`'s follow of `subject`, at the record key `rkey`; resolves to its URI. */
async function follow(did: string, subject: string, rkey: string): Promise<string> {
	const response = await test.recordCreate(FOLLOW, {
		did,
		rkey,
		record: { subject, createdAt: '2026-11-21T12:00:00.000Z' }
	});

	expect(response.status).toBe(200);

	return `at://${did}/${FOLLOW}/${rkey}`;
}

describe(QUERY, () => {
	// The follow record script keeps only follows of a listing HappyView has.
	beforeEach(async () => {
		await deliver(LISTING, ROOT, '3lbx2kq7aaa2c', partyListing());
		await deliver(LISTING, ROOT, '3lbx2kq7bbb2c', partyListing());
	});

	it('should count each account following the subject once, however many follows it wrote', async () => {
		await follow('did:plc:alice', PARTY, '3lbx2kq7ccc2c');
		await follow('did:plc:alice', PARTY, '3lbx2kq7ddd2c');
		await follow('did:plc:bob', PARTY, '3lbx2kq7eee2c');
		await follow('did:plc:carol', OTHER, '3lbx2kq7fff2c');

		const response = await test.query(QUERY, { subject: PARTY });

		expect(response).toEqual({ status: 200, body: { followers: 2, follows: [] } });
	});

	it("should list the actor's follows of the subject in the order they were written", async () => {
		const later = await follow('did:plc:dana', PARTY, '3lbx2kq7hhh2c');
		const earlier = await follow('did:plc:dana', PARTY, '3lbx2kq7ggg2c');
		await follow('did:plc:dana', OTHER, '3lbx2kq7iii2c');

		const response = await test.query(QUERY, { subject: PARTY, actor: 'did:plc:dana' });

		expect(response.body).toMatchObject({ follows: [earlier, later] });
	});
});
