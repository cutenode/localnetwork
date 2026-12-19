import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { IdentityResolver } from '../atproto/identity';
import { silentLogger } from '../logger';
import { ZoneChangeError } from '../services/events';
import { unclaimedDjUri } from '../services/unclaimed-djs';
import { createTestServices, ROOT } from '../testing/core';
import { eventValues, parseEventForm, zoneChoice } from './event';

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
