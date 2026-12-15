import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { spaceRecordUri } from '../atproto/spaces';
import { newToken } from '../auth/session';
import { ForbiddenError, UserError } from '../core';
import { PREVIEW_MS, sealPreview } from '../flags/preview';
import { createTestServices } from '../testing/core';
import { answersWith, flagsOff } from '#lib/testing/flags.ts';
import { flagGroupRecord, flagRecord, FlagService } from './flags';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

const OTHER = 'did:plc:other';

/** An ops flag. */
const FLAG = 'parityCanary';

/** An ops flag that changes public pages, which its catalog file lists in `showsOn`. */
const PAGE_FLAG = 'pauseRecordingStream';

/** A release flag, which goes once it's rolled out. */
const RELEASE = 'dashboardCalendar';

const off = { enabled: true, everyone: false, percentage: 0, groups: [], dids: [] };

describe('FlagService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ] });
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const stored = (collection: string, rkey: string) =>
		t.net.spaceRecords.get(`${t.spaces.staff}|${t.core.rootDid}|${collection}|${rkey}`);

	const moderator = async (...permissions: ('flags' | 'flagGroups')[]) => {
		const admin = await t.viewer(ADMIN);
		await t.staff.grant(admin, MOD, 'moderator');

		if (permissions.length > 0) await t.staff.setPermissions(admin, MOD, permissions);

		return t.viewer(MOD);
	};

	it('starts every flag off, for everyone', async () => {
		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.answers(DJ)).toEqual(
			answersWith(FLAG, { enabled: true, signedOut: false, everyone: false, percentage: 0, targeted: false })
		);
	});

	it('lets an override set a flag on this server, whatever its record says', async () => {
		await t.flags.updateFlag(await t.viewer(ADMIN), FLAG, { ...off, enabled: true, everyone: true });

		const forcedOff = new FlagService(t.core, t.staff, { [FLAG]: false });
		const forcedOn = new FlagService(t.core, t.staff, { [FLAG]: true });

		expect(await forcedOff.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await forcedOff.answers(null)).toEqual(
			answersWith(FLAG, { enabled: false, signedOut: true, everyone: true, percentage: 0, targeted: false })
		);

		await t.flags.updateFlag(await t.viewer(ADMIN), FLAG, { ...off, enabled: false });

		expect(await forcedOn.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: true });
		expect(await forcedOn.flag(FLAG)).toMatchObject({ enabled: false });
	});

	it('refuses an override for a flag that is not in the catalog', () => {
		expect(() => new FlagService(t.core, t.staff, { noSuchFlag: true })).toThrow(
			'FLAG_OVERRIDES names noSuchFlag, which is not in flags/catalog'
		);
	});

	it('reads the index again after failing to', async () => {
		vi.spyOn(t.db, 'selectFrom').mockImplementationOnce(() => {
			throw new Error('the disk went away');
		});

		await expect(t.flags.evaluate(null)).rejects.toThrow('the disk went away');
		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });
	});

	it('turns a flag on for one account and no one else', async () => {
		await t.flags.updateFlag(await t.viewer(ADMIN), FLAG, { ...off, dids: [DJ] });

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });
		expect(await t.flags.evaluate(OTHER)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });
	});

	it('turns a flag on for a group, and follows its members', async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', members: [DJ] });
		await t.flags.updateFlag(admin, FLAG, { ...off, groups: [rkey] });

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });
		expect(await t.flags.evaluate(OTHER)).toEqual({ ...flagsOff, [FLAG]: false });

		await t.flags.updateGroup(admin, rkey, { name: 'Beta', members: [OTHER] });

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.evaluate(OTHER)).toEqual({ ...flagsOff, [FLAG]: true });
	});

	it('gives a signed-out visitor an ops flag only while every account has it', async () => {
		const admin = await t.viewer(ADMIN);
		await t.flags.updateFlag(admin, FLAG, { ...off, percentage: 99, dids: [DJ] });

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });
		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });

		await t.flags.updateFlag(admin, FLAG, { ...off, percentage: 100 });

		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: true });

		await t.flags.updateFlag(admin, FLAG, { ...off, everyone: true });

		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: true });
	});

	describe('signed-out visitors', () => {
		it('start without a release flag, even once every account has it', async () => {
			// Arrange
			const admin = await t.viewer(ADMIN);

			// Act
			await t.flags.updateFlag(admin, RELEASE, { ...off, everyone: true });

			// Assert
			expect(await t.flags.evaluate(DJ)).toMatchObject({ [RELEASE]: true });
			expect(await t.flags.evaluate(null)).toMatchObject({ [RELEASE]: false });
			expect(await t.flags.flag(RELEASE)).toMatchObject({ signedOut: false });
		});

		it('get a release flag only once it is on for every account', async () => {
			const admin = await t.viewer(ADMIN);

			await expect(t.flags.updateFlag(admin, RELEASE, { ...off, percentage: 99, signedOut: true })).rejects.toThrow(
				'Turn it on for every account first'
			);
			expect(stored(COLLECTION.staffFlag, RELEASE)).toBeUndefined();

			await t.flags.updateFlag(admin, RELEASE, { ...off, percentage: 100, signedOut: true });

			expect(await t.flags.evaluate(null)).toMatchObject({ [RELEASE]: true });
			expect(stored(COLLECTION.staffFlag, RELEASE)?.value).toMatchObject({ signedOut: true });
		});

		it('lose a release flag when a save takes it below every account, and keep it through turning it off', async () => {
			const admin = await t.viewer(ADMIN);
			await t.flags.updateFlag(admin, RELEASE, { ...off, everyone: true, signedOut: true });
			await t.flags.updateFlag(admin, RELEASE, { ...off, everyone: true, signedOut: true, enabled: false });

			expect(await t.flags.flag(RELEASE)).toMatchObject({ signedOut: true });

			await t.flags.updateFlag(admin, RELEASE, { ...off, percentage: 50, signedOut: true });
			await t.audit.idle();

			expect(await t.flags.evaluate(null)).toMatchObject({ [RELEASE]: false });
			expect(await t.flags.flag(RELEASE)).toMatchObject({ signedOut: false });
			expect(stored(COLLECTION.staffFlag, RELEASE)?.value).toMatchObject({ signedOut: false });
			expect(JSON.parse((await t.audit.list({ action: 'flag.update' }))[0].changes ?? '')).toEqual([
				{ field: 'enabled', before: 'false', after: 'true' },
				{ field: 'everyone', before: 'true', after: 'false' },
				{ field: 'percentage', before: '0', after: '50' },
				{ field: 'signedOut', before: 'true', after: 'false' }
			]);

			// Back at every account, they stay out until someone turns them on again.
			await t.flags.updateFlag(admin, RELEASE, { ...off, everyone: true });

			expect(await t.flags.evaluate(null)).toMatchObject({ [RELEASE]: false });
		});

		it('follow every account for an ops flag, whatever a save asks, so a kill switch works with no account', async () => {
			const admin = await t.viewer(ADMIN);
			await t.flags.updateFlag(admin, PAGE_FLAG, { ...off, everyone: true });

			expect(await t.flags.evaluate(null)).toMatchObject({ [PAGE_FLAG]: true });
			expect(stored(COLLECTION.staffFlag, PAGE_FLAG)?.value).toMatchObject({ signedOut: true });

			await t.flags.updateFlag(admin, PAGE_FLAG, { ...off, percentage: 99, signedOut: true });

			expect(await t.flags.evaluate(null)).toMatchObject({ [PAGE_FLAG]: false });
			expect(await t.flags.flag(PAGE_FLAG)).toMatchObject({ signedOut: false });
		});

		it('read a record that does not say as off for a release flag and as everyone for an ops flag', async () => {
			const at = '2026-11-01T00:00:00.000Z';
			const record = { everyone: true, percentage: 0, groups: [], dids: [], updatedBy: ADMIN, updatedAt: at };

			for (const key of [RELEASE, PAGE_FLAG]) {
				const uri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, key);
				await t.flags.indexFlag(uri, { ...record, key });
			}

			expect(await t.flags.evaluate(null)).toMatchObject({ [RELEASE]: false, [PAGE_FLAG]: true });
			expect(await t.flags.answers(null)).toEqual(
				expect.arrayContaining([
					expect.objectContaining({ key: RELEASE, signedOut: false }),
					expect.objectContaining({ key: PAGE_FLAG, signedOut: true })
				])
			);
		});

		it('never have a release flag a record says they have while it is below every account', async () => {
			const uri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, RELEASE);
			const at = '2026-11-01T00:00:00.000Z';

			await t.flags.indexFlag(uri, {
				key: RELEASE,
				signedOut: true,
				everyone: false,
				percentage: 99,
				groups: [],
				dids: [],
				updatedBy: ADMIN,
				updatedAt: at
			});

			expect(await t.flags.evaluate(null)).toMatchObject({ [RELEASE]: false });
		});

		it('get every flag an override turns on', async () => {
			expect(await new FlagService(t.core, t.staff, { [RELEASE]: true }).evaluate(null)).toMatchObject({
				[RELEASE]: true
			});
		});
	});

	it('tells a caller its own targeting and never who else', async () => {
		await t.flags.updateFlag(await t.viewer(ADMIN), FLAG, { ...off, percentage: 25, dids: [DJ] });

		expect(await t.flags.answers(DJ)).toEqual(
			answersWith(FLAG, { enabled: true, signedOut: false, everyone: false, percentage: 25, targeted: true })
		);
		expect(await t.flags.answers(OTHER)).toEqual(
			answersWith(FLAG, { enabled: true, signedOut: false, everyone: false, percentage: 25, targeted: false })
		);
		expect(await t.flags.answers(null)).toEqual(
			answersWith(FLAG, { enabled: true, signedOut: false, everyone: false, percentage: 25, targeted: false })
		);
	});

	it('turns a flag off for everyone and keeps who it was for', async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', members: [OTHER] });
		const targeting = { everyone: true, percentage: 30, groups: [rkey], dids: [DJ] };
		await t.flags.updateFlag(admin, FLAG, { ...targeting, enabled: true });
		await t.flags.updateFlag(admin, FLAG, { ...targeting, enabled: false });
		await t.audit.idle();

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.evaluate(OTHER)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.answers(DJ)).toEqual(
			answersWith(FLAG, { enabled: false, signedOut: true, everyone: true, percentage: 30, targeted: true })
		);
		expect(stored(COLLECTION.staffFlag, FLAG)?.value).toMatchObject({ enabled: false, ...targeting });
		expect(await t.flags.flag(FLAG)).toMatchObject({ enabled: false, everyone: true, percentage: 30 });
		const [entry] = await t.audit.list({ action: 'flag.update' });

		expect(entry).toMatchObject({ summary: `Turned ${FLAG} off for everyone` });
		expect(JSON.parse(entry.changes ?? '')).toEqual([{ field: 'enabled', before: 'true', after: 'false' }]);

		await t.flags.updateFlag(admin, FLAG, { ...targeting, enabled: true });
		await t.audit.idle();

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });
		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: true });
		expect((await t.audit.list({ action: 'flag.update' }))[0]).toMatchObject({ summary: `Turned ${FLAG} back on` });
	});

	it('reads a synced record that does not say whether it is enabled as enabled', async () => {
		const uri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, FLAG);
		const record = { key: FLAG, everyone: true, percentage: 0, groups: [], dids: [], updatedBy: ADMIN };

		await t.flags.indexFlag(uri, { ...record, updatedAt: '2026-11-01T00:00:00.000Z' });

		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: true });

		await t.flags.indexFlag(uri, { ...record, enabled: false, updatedAt: '2026-11-02T00:00:00.000Z' });

		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });
		expect(await t.flags.flag(FLAG)).toMatchObject({ enabled: false, everyone: true });
	});

	it('writes to the staff space and logs what changed', async () => {
		await t.flags.updateFlag(await t.viewer(ADMIN), FLAG, { ...off, percentage: 10, dids: [DJ] });
		await t.audit.idle();

		expect(stored(COLLECTION.staffFlag, FLAG)?.value).toMatchObject({
			key: FLAG,
			percentage: 10,
			dids: [DJ],
			updatedBy: ADMIN
		});
		const [entry] = await t.audit.list({ action: 'flag.update' });

		expect(entry).toMatchObject({ actorDid: ADMIN, actorRole: 'admin', subject: FLAG, subjectKind: 'flag' });
		expect(JSON.parse(entry.changes ?? '')).toEqual([
			{ field: 'percentage', before: '0', after: '10' },
			{ field: 'accounts', before: '', after: DJ }
		]);
	});

	it('writes nothing when saving changes nothing', async () => {
		const admin = await t.viewer(ADMIN);
		await t.flags.updateFlag(admin, FLAG, { ...off, dids: [DJ] });
		await t.flags.updateFlag(admin, FLAG, { ...off, dids: [DJ] });
		await t.audit.idle();

		expect(await t.audit.list({ action: 'flag.update' })).toHaveLength(1);
	});

	it('writes nothing when saving a group changes nothing', async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', description: 'Early', members: [DJ, OTHER] });
		const before = stored(COLLECTION.staffGroup, rkey)?.cid;
		await t.flags.updateGroup(admin, rkey, { name: 'Beta', description: 'Early', members: [OTHER, DJ] });
		await t.audit.idle();

		expect(stored(COLLECTION.staffGroup, rkey)?.cid).toBe(before);
		expect(await t.audit.list({ action: 'flagGroup.update' })).toEqual([]);
	});

	it('audits only the group fields that changed', async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', description: 'Early', members: [DJ] });
		await t.flags.updateGroup(admin, rkey, { name: 'Beta', description: 'Testers', members: [DJ] });
		await t.audit.idle();
		const [entry] = await t.audit.list({ action: 'flagGroup.update' });

		expect(stored(COLLECTION.staffGroup, rkey)?.value).toMatchObject({ description: 'Testers' });
		expect(JSON.parse(entry.changes ?? '')).toEqual([{ field: 'description', before: 'Early', after: 'Testers' }]);
	});

	it("names the description's language, keeping it through saves that leave the description alone", async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', description: 'Early', members: [DJ] });
		expect(stored(COLLECTION.staffGroup, rkey)?.value.langs).toEqual(['en']);
		// As if the description had been written in German.
		stored(COLLECTION.staffGroup, rkey)!.value.langs = ['de'];

		await t.flags.updateGroup(admin, rkey, { name: 'Beta', description: 'Early', members: [DJ, OTHER] });
		expect(stored(COLLECTION.staffGroup, rkey)?.value.langs).toEqual(['de']);
		await t.flags.updateGroup(admin, rkey, { name: 'Beta', description: 'Testers', members: [DJ, OTHER] });
		expect(stored(COLLECTION.staffGroup, rkey)?.value.langs).toEqual(['en']);
		await t.flags.updateGroup(admin, rkey, { name: 'Beta', members: [DJ, OTHER] });
		expect(stored(COLLECTION.staffGroup, rkey)?.value.langs).toBeUndefined();
	});

	it('refuses an unknown flag, a bad percentage and a group that is gone', async () => {
		const admin = await t.viewer(ADMIN);

		await expect(t.flags.updateFlag(admin, 'noSuchFlag', off)).rejects.toBeInstanceOf(UserError);
		await expect(t.flags.updateFlag(admin, FLAG, { ...off, percentage: 101 })).rejects.toThrow('0 to 100');
		await expect(t.flags.updateFlag(admin, FLAG, { ...off, percentage: 1.5 })).rejects.toThrow('0 to 100');
		await expect(t.flags.updateFlag(admin, FLAG, { ...off, groups: ['nope'] })).rejects.toThrow('no longer exists');
		expect(stored(COLLECTION.staffFlag, FLAG)).toBeUndefined();
	});

	it('lists a flag with its groups and accounts by name', async () => {
		const admin = await t.viewer(ADMIN);
		await t.accounts.recordLogin({
			did: DJ,
			handle: 'dj.test',
			pdsUrl: null,
			grantedScope: 'atproto',
			spacesCapable: true,
			publicWrites: true
		});
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', description: 'Early', members: [DJ, OTHER] });
		await t.flags.updateFlag(admin, FLAG, { ...off, groups: [rkey], dids: [DJ] });

		expect(await t.flags.flag(FLAG)).toMatchObject({
			key: FLAG,
			groups: [{ rkey, name: 'Beta' }],
			accounts: [{ did: DJ, handle: 'dj.test' }]
		});
		expect(await t.flags.group(rkey)).toMatchObject({
			name: 'Beta',
			description: 'Early',
			members: [{ did: DJ, handle: 'dj.test' }, { did: OTHER }],
			flags: [FLAG]
		});
		expect(await t.flags.flag('noSuchFlag')).toBeNull();
		expect(await t.flags.group('nope')).toBeNull();
	});

	it('lists the kinds of page a flag shows on from its catalog file, and none when it names none', async () => {
		expect((await t.flags.flag(PAGE_FLAG))?.showsOn).toEqual(['set', 'mix']);
		expect((await t.flags.flag(FLAG))?.showsOn).toEqual([]);
	});

	it('gives a release flag the date its catalog file says to remove it by, and an ops flag none', async () => {
		expect((await t.flags.flag(RELEASE))?.removeBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect((await t.flags.flag(FLAG))?.removeBy).toBeUndefined();
	});

	it('says a release flag is ready to remove once every account and signed-out visitors have had it for 30 days', async () => {
		const uri = (key: string) => spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, key);
		const dids: string[] = [];
		const record = { everyone: false, percentage: 0, groups: [], dids, updatedBy: ADMIN, signedOut: true };

		const ready = async (gates: Partial<typeof record & { enabled: boolean }>, updatedAt: string, key = RELEASE) => {
			// Each case starts from no record, since the index keeps a newer one over an older.
			await t.flags.removeFlagByUri(uri(key));
			await t.flags.indexFlag(uri(key), { ...record, key, ...gates, updatedAt });

			return (await t.flags.flag(key))?.readyToRemove;
		};

		vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00.000Z'), toFake: ['Date'] });

		try {
			expect(await ready({ everyone: true }, '2026-11-01T12:00:00.000Z')).toBe(true);
			expect(await ready({ percentage: 100 }, '2026-11-01T12:00:00.000Z')).toBe(true);
			expect(await ready({ everyone: true }, '2026-11-01T12:00:00.001Z')).toBe(false);
			expect(await ready({ percentage: 99, dids: [DJ] }, '2026-01-01T00:00:00.000Z')).toBe(false);
			expect(await ready({ everyone: true, enabled: false }, '2026-01-01T00:00:00.000Z')).toBe(false);
			// Deleting it would hand it to signed-out visitors, who staff haven't given it to.
			expect(await ready({ everyone: true, signedOut: false }, '2026-01-01T00:00:00.000Z')).toBe(false);
			// An ops flag stays, however long it's been on.
			expect(await ready({ everyone: true }, '2026-01-01T00:00:00.000Z', FLAG)).toBe(false);
		} finally {
			vi.useRealTimers();
		}

		await t.flags.removeFlagByUri(uri(RELEASE));

		expect((await t.flags.flag(RELEASE))?.readyToRemove).toBe(false);
	});

	it('shows a group that has gone by its key, so a flag still naming it can be fixed', async () => {
		const at = '2026-11-01T00:00:00.000Z';
		const uri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, FLAG);

		await t.flags.indexFlag(uri, {
			key: FLAG,
			everyone: false,
			percentage: 0,
			groups: ['gone'],
			dids: [],
			updatedBy: ADMIN,
			updatedAt: at
		});

		expect(await t.flags.flag(FLAG)).toMatchObject({ groups: [{ rkey: 'gone', name: 'gone' }] });
		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });
	});

	it('lists groups by name', async () => {
		const admin = await t.viewer(ADMIN);
		await t.flags.createGroup(admin, { name: 'Zines', members: [] });
		await t.flags.createGroup(admin, { name: 'Beta', members: [] });

		expect((await t.flags.groups()).map((group) => group.name)).toEqual(['Beta', 'Zines']);
	});

	it('refuses two groups with one name, whatever the case', async () => {
		const admin = await t.viewer(ADMIN);
		const beta = await t.flags.createGroup(admin, { name: 'Beta', members: [] });
		const other = await t.flags.createGroup(admin, { name: 'Other', members: [] });

		await expect(t.flags.createGroup(admin, { name: 'beta', members: [] })).rejects.toThrow('already a group');
		await expect(t.flags.updateGroup(admin, other, { name: 'BETA', members: [] })).rejects.toThrow('already a group');
		await expect(t.flags.updateGroup(admin, beta, { name: 'BETA', members: [] })).resolves.toBeUndefined();
	});

	it('renames a group without touching the flags that use it', async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', members: [DJ] });
		await t.flags.updateFlag(admin, FLAG, { ...off, groups: [rkey] });
		const before = stored(COLLECTION.staffFlag, FLAG)?.cid;
		await t.flags.updateGroup(admin, rkey, { name: 'Early', members: [DJ] });

		expect(stored(COLLECTION.staffFlag, FLAG)?.cid).toBe(before);
		expect(await t.flags.flag(FLAG)).toMatchObject({ groups: [{ rkey, name: 'Early' }] });
		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });
	});

	it("won't delete a group a flag uses, then does once it's free", async () => {
		const admin = await t.viewer(ADMIN);
		const rkey = await t.flags.createGroup(admin, { name: 'Beta', members: [DJ] });
		await t.flags.updateFlag(admin, FLAG, { ...off, groups: [rkey] });

		await expect(t.flags.deleteGroup(admin, rkey)).rejects.toThrow(`Take it off ${FLAG} first`);
		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });

		await t.flags.updateFlag(admin, FLAG, off);
		await t.flags.deleteGroup(admin, rkey);
		await t.audit.idle();

		expect(stored(COLLECTION.staffGroup, rkey)).toBeUndefined();
		expect(await t.flags.groups()).toEqual([]);
		expect((await t.audit.list({ action: 'flagGroup.delete' }))[0]).toMatchObject({
			subject: rkey,
			subjectKind: 'flagGroup'
		});
		await expect(t.flags.deleteGroup(admin, rkey)).rejects.toThrow('no longer exists');
		await expect(t.flags.updateGroup(admin, rkey, { name: 'Gone', members: [] })).rejects.toThrow('no longer exists');
	});

	it('takes a flag and a group from a sync, and forgets them when their records go', async () => {
		const flagUri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, FLAG);
		const groupUri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffGroup, '3lzy2ji4nms2z');
		const at = '2026-11-01T00:00:00.000Z';

		await t.flags.indexGroup(groupUri, { name: 'Beta', members: [DJ], createdAt: at, updatedBy: ADMIN, updatedAt: at });
		await t.flags.indexFlag(flagUri, {
			key: FLAG,
			everyone: false,
			percentage: 0,
			groups: ['3lzy2ji4nms2z'],
			dids: [],
			updatedBy: ADMIN,
			updatedAt: at
		});

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: true });

		await t.flags.removeGroupByUri(groupUri);

		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });

		await t.flags.indexFlag(flagUri, {
			key: FLAG,
			everyone: true,
			percentage: 0,
			groups: [],
			dids: [],
			updatedBy: ADMIN,
			updatedAt: at
		});

		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: true });

		await t.flags.removeFlagByUri(flagUri);

		expect(await t.flags.evaluate(null)).toEqual({ ...flagsOff, [FLAG]: false });
	});

	it('keeps a newer save when the sync delivers an older flag or group record after it', async () => {
		const admin = await t.viewer(ADMIN);
		vi.useFakeTimers({ now: new Date('2026-12-01T12:00:00.000Z'), toFake: ['Date'] });

		try {
			const rkey = await t.flags.createGroup(admin, { name: 'Beta', members: [DJ] });
			await t.flags.updateFlag(admin, FLAG, { ...off, dids: [DJ] });
			const oldGroup = stored(COLLECTION.staffGroup, rkey);
			const oldFlag = stored(COLLECTION.staffFlag, FLAG);
			vi.setSystemTime(new Date('2026-12-01T12:00:00.001Z'));
			await t.flags.updateGroup(admin, rkey, { name: 'Early', members: [OTHER] });
			await t.flags.updateFlag(admin, FLAG, { ...off, groups: [rkey] });

			await t.flags.indexFlag(oldFlag!.uri, flagRecord.parse(oldFlag!.value));
			await t.flags.indexGroup(oldGroup!.uri, flagGroupRecord.parse(oldGroup!.value));

			expect(await t.flags.flag(FLAG)).toMatchObject({ groups: [{ rkey, name: 'Early' }], accounts: [] });
		} finally {
			vi.useRealTimers();
		}

		expect(await t.flags.evaluate(OTHER)).toEqual({ ...flagsOff, [FLAG]: true });
		expect(await t.flags.evaluate(DJ)).toEqual({ ...flagsOff, [FLAG]: false });
	});

	it('ignores a record for a flag that has left the catalog', async () => {
		const at = '2026-11-01T00:00:00.000Z';
		const uri = spaceRecordUri(t.spaces.staff, t.core.rootDid, COLLECTION.staffFlag, 'retired');

		await t.flags.indexFlag(uri, {
			key: 'retired',
			everyone: true,
			percentage: 0,
			groups: [],
			dids: [],
			updatedBy: ADMIN,
			updatedAt: at
		});

		expect(Object.keys(await t.flags.evaluate(null))).toEqual(Object.keys(flagsOff));
		expect((await t.flags.list()).map((flag) => flag.key)).toEqual(Object.keys(flagsOff));
	});

	describe('previewing a flag in your own browser', () => {
		const token = newToken();

		const cookie = (did: string) =>
			sealPreview({ did, flags: { [FLAG]: true }, expiresAt: Date.now() + PREVIEW_MS }, token);

		it('applies to staff holding the flags grant, and stops when the grant goes', async () => {
			const mod = await moderator('flags');

			expect(await t.flags.preview(mod, cookie(MOD), token)).toEqual({ [FLAG]: true });

			await t.staff.setPermissions(await t.viewer(ADMIN), MOD, ['flagGroups']);

			expect(await t.flags.preview(await t.viewer(MOD), cookie(MOD), token)).toBeNull();
			expect(await t.flags.preview(await t.viewer(DJ), cookie(DJ), token)).toBeNull();
		});

		it('logs each preview, and refuses anyone without the grant or a flag not in the catalog', async () => {
			const admin = await t.viewer(ADMIN);
			await t.flags.recordPreview(admin, FLAG, true);
			await t.flags.recordPreview(admin, FLAG, null);
			await t.audit.idle();

			expect((await t.audit.list({ action: 'flag.preview' })).map((entry) => entry.summary)).toEqual([
				`Stopped previewing ${FLAG}`,
				`Previewed ${FLAG} on in their own browser`
			]);
			await expect(t.flags.recordPreview(await t.viewer(DJ), FLAG, true)).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.flags.recordPreview(admin, 'noSuchFlag', true)).rejects.toBeInstanceOf(UserError);
		});
	});

	describe('who may change them', () => {
		it('lets a moderator do only what they were given', async () => {
			const onlyFlags = await moderator('flags');

			await expect(t.flags.updateFlag(onlyFlags, FLAG, { ...off, dids: [DJ] })).resolves.toBeUndefined();
			await expect(t.flags.createGroup(onlyFlags, { name: 'Beta', members: [] })).rejects.toBeInstanceOf(
				ForbiddenError
			);

			await t.staff.setPermissions(await t.viewer(ADMIN), MOD, ['flagGroups']);
			const onlyGroups = await t.viewer(MOD);

			await expect(t.flags.createGroup(onlyGroups, { name: 'Beta', members: [] })).resolves.toEqual(expect.any(String));
			await expect(t.flags.updateFlag(onlyGroups, FLAG, off)).rejects.toBeInstanceOf(ForbiddenError);
			await t.audit.idle();

			expect((await t.audit.list({ action: 'flag.update' }))[0]).toMatchObject({
				actorDid: MOD,
				actorRole: 'moderator'
			});
		});

		it('turns away a moderator with no permissions and anyone without a role', async () => {
			const bare = await moderator();
			const dj = await t.viewer(DJ);

			await expect(t.flags.updateFlag(bare, FLAG, off)).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.flags.updateFlag(dj, FLAG, off)).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.flags.createGroup(dj, { name: 'Beta', members: [] })).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.flags.updateGroup(dj, 'x', { name: 'Beta', members: [] })).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.flags.deleteGroup(dj, 'x')).rejects.toBeInstanceOf(ForbiddenError);
		});
	});
});
