import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { HappyViewClient } from '../happyview/client';
import { parseSpaceUri } from '../atproto/spaces';
import { createTestServices } from '../testing/core';
import { type FollowedListing, FollowService } from './follows';

const ADMIN = 'did:plc:admin';

const FAN = 'did:plc:fan';

const MARA = 'did:plc:mara';

describe('FollowService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	/** A listed party, by its listing. */
	let party: FollowedListing;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, FAN, MARA], flagOverrides: { spacePages: true } });
		const admin = await t.viewer(ADMIN);
		const space = await t.parties.start(admin, { basics: { name: 'Followed' }, avatar: 'keep', publish: true });
		await t.sharedSpaces.setListed(admin, space, true);
		party = {
			uri: `at://${t.core.rootDid}/${COLLECTION.listing}/${parseSpaceUri(space)!.skey}`,
			name: 'Followed',
			space
		};
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	/** A FollowService over a directory that answers every query with `body`. */
	const answering = (body: string) =>
		new FollowService(
			t.core,
			new HappyViewClient({ url: 'http://happyview.test', fetch: async () => new Response(body) }),
			0
		);

	const follows = () => [...t.net.records.keys()].filter((key) => key.startsWith(`${FAN}|${COLLECTION.follow}|`));

	it('passes on a directory answer that is not JSON, rather than calling following unavailable', async () => {
		await t.follows.follow(await t.viewer(FAN), party);

		await expect(answering('<html>').unfollow(await t.viewer(FAN), party)).rejects.toThrow(SyntaxError);
		expect(follows()).toHaveLength(1);
	});

	it('says whether an account follows anyone', async () => {
		expect(await t.follows.followsAny(FAN)).toBe(false);

		await t.follows.follow(await t.viewer(FAN), party);

		expect(await t.follows.followsAny(FAN)).toBe(true);
		expect(await t.follows.followsAny(ADMIN)).toBe(false);
	});

	/** Mara's profile, as the directory serves it. */
	const maraProfile = async () => {
		await t.profiles.save(await t.viewer(MARA), { basics: { name: 'Mara Lind' }, avatar: 'keep', swap: null });
		const profile = await t.profiles.get(MARA);

		if (!profile) throw new Error('no profile for Mara');

		return profile;
	};

	it('follows and unfollows a person, counted apart from the parties they follow', async () => {
		const mara = await maraProfile();
		const fan = await t.viewer(FAN);

		await t.follows.follow(fan, mara);
		await t.follows.follow(fan, mara);
		await t.follows.follow(await t.viewer(ADMIN), mara);

		expect(follows()).toHaveLength(1);
		expect(await t.follows.state(mara, FAN)).toEqual({ followers: 2, following: true });
		expect(await t.follows.state(party, FAN)).toEqual({ followers: 0, following: false });

		await t.follows.follow(fan, party);
		await t.follows.unfollow(fan, mara);

		expect(await t.follows.state(mara, FAN)).toEqual({ followers: 1, following: false });
		expect(await t.follows.state(party, FAN)).toEqual({ followers: 1, following: true });
		await t.audit.idle();
		const audited = await t.audit.list({ action: 'follow' });
		expect(
			audited.map(({ action, subject, subjectKind, summary }) => ({ action, subject, subjectKind, summary }))
		).toEqual(
			expect.arrayContaining([
				{ action: 'follow.create', subject: mara.uri, subjectKind: 'profile', summary: 'Followed Mara Lind' },
				{ action: 'follow.delete', subject: mara.uri, subjectKind: 'profile', summary: 'Unfollowed Mara Lind' },
				{ action: 'follow.create', subject: party.space, subjectKind: 'space', summary: 'Followed Followed' }
			])
		);
	});

	it('only follows a listed party, never an act or a venue, though they are listed', async () => {
		const venue = await t.venues.add(await t.viewer(ADMIN), {
			name: 'Tresor',
			address: { locality: 'Berlin', country: 'DE' }
		});

		const listing = {
			uri: `at://${t.core.rootDid}/${COLLECTION.listing}/${venue.skey}`,
			name: 'Tresor',
			space: venue.space
		};

		await t.turnOn(ADMIN, 'performer');
		const act = await t.sharedSpaces.createAct(await t.viewer(ADMIN), { form: 'duo', basics: { name: 'Crew' } });
		await t.sharedSpaces.setListed(await t.viewer(ADMIN), act, true);
		const actListing = `at://${t.core.rootDid}/${COLLECTION.listing}/${parseSpaceUri(act)!.skey}`;

		await expect(t.follows.follow(await t.viewer(FAN), listing)).rejects.toThrow('That page is not listed');
		await expect(t.follows.follow(await t.viewer(FAN), { uri: actListing, name: 'Crew', space: act })).rejects.toThrow(
			'That page is not listed'
		);
		expect(follows()).toEqual([]);

		await t.follows.follow(await t.viewer(FAN), party);
		expect(follows()).toHaveLength(1);
	});

	it("doesn't let a person follow themselves", async () => {
		const mara = await maraProfile();

		await expect(t.follows.follow(await t.viewer(MARA), mara)).rejects.toThrow("You can't follow yourself");
		expect(await t.follows.state(mara, MARA)).toEqual({ followers: 0, following: false });
	});

	it('deletes nothing for a follow the directory names without a record key', async () => {
		await t.follows.follow(await t.viewer(FAN), party);
		const directory = answering(JSON.stringify({ followers: 1, follows: [`at://${FAN}/${COLLECTION.follow}`] }));

		await directory.unfollow(await t.viewer(FAN), party);

		expect(follows()).toHaveLength(1);
		await t.audit.idle();
		expect((await t.audit.list({ action: 'follow' })).map((entry) => entry.action)).toEqual(['follow.create']);
	});
});
