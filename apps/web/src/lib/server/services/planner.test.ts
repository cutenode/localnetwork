import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { Viewer } from '#lib/types.ts';
import { plannerSpace } from '../atproto/spaces';
import { createTestServices, ROOT } from '../testing/core';
import { PlannerService } from './planner';

const ADMIN = 'did:plc:admin';

const PROMOTER = 'did:plc:promoter';

/** An account whose PDS can't write to spaces. */
const LEGACY = 'did:plc:legacy';

/** A DJ, by their profile's URI. */
const dj = (did: string) => performerUri(ROOT, { kind: 'dj', did });

describe('PlannerService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let promoter: Viewer;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [PROMOTER] });
		promoter = await t.viewer(PROMOTER);
		await t.turnOn(PROMOTER, 'promoter');
	});
	afterEach(async () => {
		vi.useRealTimers();
		await t.audit.idle();
		await t.db.destroy();
	});

	it('is only for promoters, and writes nothing for anyone else', async () => {
		t.capable.add(ADMIN);
		const admin = await t.viewer(ADMIN);
		const refusal = 'The planner is for promoters. Turn on I put on shows in your profile first.';

		await expect(t.planner.save(admin, dj('did:plc:first'))).rejects.toThrow(refusal);
		await expect(t.planner.shows(admin)).rejects.toThrow(refusal);
		expect(t.net.spaces.has(plannerSpace(ADMIN))).toBe(false);

		await t.turnOn(ADMIN, 'promoter');
		await t.planner.save(admin, dj('did:plc:first'));

		expect((await t.planner.saves(admin)).map((save) => save.performer)).toEqual([dj('did:plc:first')]);
	});

	it('asks an account whose session lapsed to sign in again', async () => {
		const lapsed = { ...(await t.viewer('did:plc:lapsed')), spacesCapable: true };
		await t.turnOn(lapsed.did, 'promoter');

		await expect(t.planner.saves(lapsed)).rejects.toMatchObject({
			message: 'Sign in again to use your planner',
			status: 401
		});
	});

	it('reads a planner space made in an earlier run without making it again', async () => {
		await t.planner.save(promoter, dj('did:plc:ept'));

		const restarted = new PlannerService(t.core, t.profiles);

		expect((await restarted.saves(promoter)).map((save) => save.performer)).toEqual([dj('did:plc:ept')]);
	});

	it('lists saves newest first, and unsaving one that was never saved writes nothing', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime('2026-10-01T00:00:00.000Z');
		await t.planner.save(promoter, dj('did:plc:first'));
		vi.setSystemTime('2026-10-02T00:00:00.000Z');
		await t.planner.save(promoter, dj('did:plc:second'), 'Ask about May');

		expect(await t.planner.saves(promoter)).toMatchObject([
			{ performer: dj('did:plc:second'), note: 'Ask about May' },
			{ performer: dj('did:plc:first') }
		]);

		await t.planner.unsave(promoter, dj('did:plc:never'));
		await t.audit.idle();
		expect((await t.audit.list({ action: 'planner' })).map((entry) => entry.action)).toEqual([
			'planner.save',
			'planner.save'
		]);
	});

	it("names the language of a save's note and a show's notes, keeping it through saves that leave the notes alone", async () => {
		await t.planner.save(promoter, dj('did:plc:quiet'));
		await t.planner.save(promoter, dj('did:plc:noted'), 'Ask about May');
		const saves = t.net.spaceRecordsIn(plannerSpace(PROMOTER), PROMOTER).map(({ value }) => [value.note, value.langs]);
		expect(saves).toEqual(
			expect.arrayContaining([
				[undefined, undefined],
				['Ask about May', ['en']]
			])
		);

		const rkey = await t.planner.saveShow(promoter, { details: { title: 'Opening', notes: 'Two rooms' }, lineup: [] });
		expect((await t.planner.show(promoter, rkey))?.langs).toEqual(['en']);
		// As if the notes had been written in German.
		const stored = t.net.spaceRecordsIn(plannerSpace(PROMOTER), PROMOTER).find(({ value }) => value.lineup);
		stored!.value.langs = ['de'];

		await t.planner.saveShow(promoter, { rkey, details: { title: 'Opening II', notes: 'Two rooms' }, lineup: [] });
		expect((await t.planner.show(promoter, rkey))?.langs).toEqual(['de']);
		await t.planner.saveShow(promoter, { rkey, details: { title: 'Opening II' }, lineup: [] });
		expect((await t.planner.show(promoter, rkey))?.langs).toBeUndefined();
	});

	it('lists planned shows by date, using when it was planned for a show without one', async () => {
		const plan = (title: string, date?: string) =>
			t.planner.saveShow(promoter, { details: { title, date }, lineup: [] });

		await plan('Long ago', '2000-04-01T20:00:00.000Z');
		await plan('Undated');
		await plan('Far off', '2999-12-01T20:00:00.000Z');
		await plan('Less long ago', '2001-07-01T20:00:00.000Z');

		// Undated sorts as planned now, between the two past shows and the future one.
		expect((await t.planner.shows(promoter)).map((show) => show.details.title)).toEqual([
			'Far off',
			'Undated',
			'Less long ago',
			'Long ago'
		]);
	});

	it("finds no show it doesn't have, and plans a new one for an unknown key", async () => {
		expect(await t.planner.show(promoter, 'nope')).toBeNull();

		const rkey = await t.planner.saveShow(promoter, { rkey: 'nope', details: { title: 'Fresh' }, lineup: [] });

		expect(rkey).not.toBe('nope');
		expect(await t.planner.show(promoter, rkey)).toMatchObject({ details: { title: 'Fresh' } });
	});

	it('keeps a personal planner and refuses accounts without spaces', async () => {
		const saved = dj('did:plc:saved');
		await t.planner.save(promoter, saved, 'note');
		await t.planner.save(promoter, saved);
		expect(await t.planner.saves(promoter)).toHaveLength(1);

		const rkey = await t.planner.saveShow(promoter, {
			details: { title: 'Show' },
			lineup: [{ performer: saved, status: 'confirmed' }]
		});

		await t.planner.saveShow(promoter, { rkey, details: { title: 'Show v2' }, lineup: [] });
		expect((await t.planner.shows(promoter)).map((s) => s.details.title)).toEqual(['Show v2']);
		await t.planner.deleteShow(promoter, rkey);
		await t.planner.unsave(promoter, saved);
		expect(await t.planner.saves(promoter)).toEqual([]);
		await t.turnOn(LEGACY, 'promoter');
		await expect(t.planner.saves(await t.viewer(LEGACY))).rejects.toThrow(/spaces/);
	});

	it('saves DJs by the performer URI, keyed by its hash, and plans a lineup of them', async () => {
		await t.planner.save(promoter, dj('did:plc:neon'));
		await t.planner.save(promoter, dj('did:plc:crew'));
		await t.planner.saveShow(promoter, { details: { title: 'Show' }, lineup: [{ performer: dj('did:plc:crew') }] });

		const stored = t.net.spaceRecordsIn(plannerSpace(PROMOTER), PROMOTER);
		const saves = stored.filter((record) => record.uri.includes(COLLECTION.plannerSave));

		const keyed = (uri: string) => [createHash('sha256').update(uri).digest('hex'), uri];

		expect(saves.map((record) => [record.uri.split('/').at(-1), record.value.performer])).toEqual(
			expect.arrayContaining([keyed(dj('did:plc:neon')), keyed(dj('did:plc:crew'))])
		);
		expect(saves).toHaveLength(2);
		expect(stored.find((record) => record.uri.includes(COLLECTION.plannerShow))?.value.lineup).toEqual([
			{ performer: dj('did:plc:crew') }
		]);
	});

	it('writes one save record when saves of a performer overlap', async () => {
		const saved = dj('did:plc:twice');

		await Promise.all([t.planner.save(promoter, saved), t.planner.save(promoter, saved)]);

		const stored = [...t.net.spaceRecords.keys()].filter((key) => key.includes(`|${COLLECTION.plannerSave}|`));
		expect(stored).toHaveLength(1);
	});

	it('shows a performer once when another client saved it twice, and unsaves every copy', async () => {
		const saved = dj('did:plc:old');

		const legacySave = (createdAt: string) =>
			t.net.client(PROMOTER).createSpaceRecord({
				space: plannerSpace(PROMOTER),
				collection: COLLECTION.plannerSave,
				record: { $type: COLLECTION.plannerSave, performer: saved, createdAt }
			});

		await t.planner.saves(promoter);
		await legacySave('2026-01-01T00:00:00.000Z');
		await legacySave('2026-02-01T00:00:00.000Z');

		expect(await t.planner.saves(promoter)).toMatchObject([
			{ performer: saved, createdAt: '2026-01-01T00:00:00.000Z' }
		]);
		await t.planner.unsave(promoter, saved);
		expect(await t.planner.saves(promoter)).toEqual([]);
	});

	it('creates the planner space when a fresh account loads saves and shows at once', async () => {
		// The planner page loads both in parallel, so both find no space and both try to create it.
		expect(await Promise.all([t.planner.saves(promoter), t.planner.shows(promoter)])).toEqual([[], []]);
		expect(t.net.spaces.has(plannerSpace(PROMOTER))).toBe(true);
	});

	it('surfaces a failed planner space creation and tries again on the next load', async () => {
		t.net.failWrites(PROMOTER);

		await expect(t.planner.saves(promoter)).rejects.toThrow('UpstreamFailure');
		expect(await t.planner.saves(promoter)).toEqual([]);
	});

	it('skips planner records that fail their lexicon', async () => {
		const saved = dj('did:plc:kept');
		await t.planner.save(promoter, saved);

		await t.net.client(PROMOTER).createSpaceRecord({
			space: plannerSpace(PROMOTER),
			collection: COLLECTION.plannerSave,
			record: { $type: COLLECTION.plannerSave, performer: 42 }
		});

		expect((await t.planner.saves(promoter)).map((save) => save.performer)).toEqual([saved]);
	});
});
