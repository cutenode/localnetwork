import type { JsonValue } from '@atproto/lex-json';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { ProjectProfile } from '#lib/types.ts';
import { ForbiddenError, UserError } from '../core';
import { HappyViewClient } from '../happyview/client';
import { createTestServices, ROOT } from '../testing/core';
import { ProjectService, slugify } from './projects';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

const profile = (name: string, overrides: Partial<ProjectProfile> = {}): ProjectProfile => ({
	name,
	kind: 'solo',
	genres: ['house'],
	location: { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 },
	...overrides
});

describe('services', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ, PROMOTER] });
		await t.staff.grant(await t.viewer(ADMIN), MOD, 'moderator');
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	describe('ProjectService', () => {
		it('slugifies names', () => {
			expect(slugify('Saffron & Sons!')).toBe('saffron-and-sons');
			expect(slugify('Ñoño')).toBe('nono');
			expect(slugify('!')).toBe('project-x');
		});

		it('publishes with compare-and-swap, unique slugs, and private details', async () => {
			const admin = await t.viewer(ADMIN);

			const first = await t.projectAdmin.create({
				actor: admin,
				profile: profile('Echo'),
				details: { bookingEmail: 'a@b.test' }
			});

			const second = await t.projectAdmin.create({ actor: admin, profile: profile('Echo') });
			expect([first.slug, second.slug]).toEqual(['echo', 'echo-2']);
			const stored = t.net.records.get(`${ROOT}|${COLLECTION.project}|${first.rkey}`);
			expect(stored?.value).toMatchObject({ slug: 'echo', revision: 1, status: 'active' });
			expect(await t.projects.details(first.uri)).toEqual({ bookingEmail: 'a@b.test' });

			const updated = await t.projectAdmin.update({
				actor: admin,
				project: first,
				profile: profile('Echo', { tagline: 'New' })
			});

			expect(updated.revision).toBe(2);
			await expect(t.projectAdmin.update({ actor: admin, project: first, profile: profile('Echo') })).rejects.toThrow(
				/changed while you were editing/
			);
		});

		it('restricts direct edits to admins and records denials', async () => {
			await expect(
				t.projectAdmin.create({ actor: await t.viewer(MOD), profile: profile('Nope') })
			).rejects.toBeInstanceOf(ForbiddenError);
			expect((await t.audit.list({ outcome: 'denied' })).length).toBe(1);
		});

		it('searches by text, distance, genre family, filters, and sorts', async () => {
			const admin = await t.viewer(ADMIN);
			await t.projectAdmin.create({
				actor: admin,
				profile: profile('Deep Current', {
					genres: ['deep house'],
					fees: [{ tier: 'emerging' }],
					formats: ['vinyl'],
					setTypes: ['warmup']
				})
			});
			await t.projectAdmin.create({
				actor: admin,
				profile: profile('Iron Pulse', {
					genres: ['hard techno'],
					location: { city: 'Hamburg', country: 'DE', latE6: 53_551_000, lngE6: 9_993_000 }
				})
			});
			await t.projectAdmin.create({
				actor: admin,
				profile: profile('No Coords', { genres: ['house'], location: { city: 'Somewhere', country: 'US' } })
			});

			expect((await t.projects.search({ q: 'current' })).items.map((p) => p.profile.name)).toEqual(['Deep Current']);
			expect((await t.projects.search({ q: 'zzz' })).total).toBe(0);
			// Lexicons count UTF-8 bytes: 80 two-byte characters must be cut to fit, not rejected.
			expect((await t.projects.search({ q: 'é'.repeat(80) })).total).toBe(0);
			expect((await t.projects.search({ genres: ['house'] })).items.map((p) => p.profile.name).sort()).toEqual([
				'Deep Current',
				'No Coords'
			]);
			const near = await t.projects.search({ near: { lat: 52.52, lng: 13.4 }, radiusKm: 50 });
			expect(near.items.map((p) => p.profile.name)).toEqual(['Deep Current']);
			expect(near.items[0].distanceKm).toBeLessThan(1);
			const wide = await t.projects.search({ near: { lat: 52.52, lng: 13.4 }, radiusKm: 400, sort: 'distance' });
			expect(wide.items.map((p) => p.profile.name)).toEqual(['Deep Current', 'Iron Pulse']);
			expect((await t.projects.search({ feeTiers: ['emerging'] })).total).toBe(1);
			expect((await t.projects.search({ formats: ['vinyl'], setTypes: ['warmup'] })).total).toBe(1);
			expect((await t.projects.search({ country: 'us' })).total).toBe(1);
			expect((await t.projects.search({ unclaimed: true })).total).toBe(3);
			expect(
				(await t.projects.search({ sort: 'name', pageSize: 2, page: 2 })).items.map((p) => p.profile.name)
			).toEqual(['No Coords']);
		});

		it('lists managed projects, and lookups by URI', async () => {
			const admin = await t.viewer(ADMIN);
			const mine = await t.projectAdmin.create({ actor: admin, profile: profile('Zephyr'), managers: [DJ] });
			const hidden = await t.projectAdmin.create({ actor: admin, profile: profile('Aurora'), managers: [DJ] });
			const other = await t.projectAdmin.create({ actor: admin, profile: profile('Other', { genres: ['disco'] }) });
			await t.projectAdmin.setStatus({ actor: admin, project: hidden, status: 'hidden' });

			expect((await t.projects.managedBy(DJ)).map((p) => p.profile.name)).toEqual(['Aurora', 'Zephyr']);
			expect((await t.projects.bySlug(mine.slug))?.counts).toBeUndefined();
			expect((await t.projects.bySlug(mine.slug, { counts: true }))?.counts).toEqual({ djs: 0 });

			// 32 root project URIs take two getProjects calls. The rest can't be the root's projects and aren't sent.
			const unknown = Array.from({ length: 30 }, (_, i) => `at://${ROOT}/${COLLECTION.project}/unknown${i}`);
			const found = await t.projects.byUris([...unknown, mine.uri, other.uri, 'not a uri', `at://${DJ}/x/y`]);
			expect([...found.keys()].sort()).toEqual([mine.uri, other.uri].sort());
			expect(await t.projects.byUri(`at://${DJ}/${COLLECTION.project}/${mine.rkey}`)).toBeNull();
			expect(await t.projects.bySlug('Not A Slug')).toBeNull();
		});

		it('only lists projects the root account published', async () => {
			await t.projectAdmin.create({ actor: await t.viewer(ADMIN), profile: profile('Official') });
			const stored = [...t.net.records.values()][0];

			await t.net.client(DJ).putRecord({ collection: COLLECTION.project, rkey: 'mine', record: stored.value });

			expect((await t.projects.search({})).items.map((p) => p.uri)).toEqual([stored.uri]);
		});

		it('waits for the directory to serve a write, and answers without it when it lags', async () => {
			const ingest = t.net.onRecord;

			// Jetstream delivers a moment after the write.
			t.net.onRecord = async (event) => {
				setTimeout(() => void ingest(event), 30);
			};

			const prompt = await t.projectAdmin.create({ actor: await t.viewer(ADMIN), profile: profile('Prompt') });
			expect((await t.projects.byUri(prompt.uri))?.cid).toBe(prompt.cid);

			const lagging = new ProjectService(t.core, t.directory, 50);
			t.net.onRecord = async () => {};

			const { project } = await lagging.publish({
				profile: profile('Late Night'),
				managers: [DJ],
				status: 'active',
				createdBy: ADMIN
			});

			expect(project).toMatchObject({
				slug: 'late-night',
				revision: 1,
				managers: [DJ],
				profile: { name: 'Late Night' }
			});
			expect(project.cid).toBe(t.net.records.get(`${ROOT}|${COLLECTION.project}|${project.rkey}`)?.cid);
			expect(await lagging.byUri(project.uri)).toBeNull();
		});

		it('skips directory projects it cannot vouch for', async () => {
			const project = await t.projectAdmin.create({ actor: await t.viewer(ADMIN), profile: profile('Vouched') });
			const { value } = t.net.records.get(`${ROOT}|${COLLECTION.project}|${project.rkey}`)!;

			const serving = (uri: string, record: JsonValue) =>
				new ProjectService(
					t.core,
					new HappyViewClient({
						url: 'http://happyview.test',
						fetch: async () => Response.json({ project: { uri, cid: project.cid, record } })
					})
				);

			expect(await serving(project.uri, value).byUri(project.uri)).toMatchObject({ slug: 'vouched' });
			expect(await serving(project.uri, { ...value, status: 'paused' }).byUri(project.uri)).toBeNull();
			expect(await serving(project.uri, { ...value, profile: { name: 'No kind' } }).byUri(project.uri)).toBeNull();
			expect(await serving(`at://${DJ}/${COLLECTION.project}/x`, value).bySlug('vouched')).toBeNull();
		});
	});

	describe('ProjectAdmin', () => {
		it('lets staff hide projects, but only admins archive them or change managers', async () => {
			const admin = await t.viewer(ADMIN);
			const mod = await t.viewer(MOD);
			const project = await t.projectAdmin.create({ actor: admin, profile: profile('Quiet') });

			await expect(
				t.projectAdmin.setStatus({ actor: await t.viewer(DJ), project, status: 'hidden' })
			).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.projectAdmin.setStatus({ actor: mod, project, status: 'archived' })).rejects.toThrow(
				/Only admins/
			);
			const hidden = await t.projectAdmin.setStatus({ actor: mod, project, status: 'hidden', reason: 'Spam' });
			expect(hidden.status).toBe('hidden');
			expect(await t.projectAdmin.setStatus({ actor: mod, project: hidden, status: 'hidden' })).toBe(hidden);
			expect((await t.projects.search({})).total).toBe(0);

			await expect(t.projectAdmin.setManagers({ actor: mod, project: hidden, managers: [DJ] })).rejects.toBeInstanceOf(
				ForbiddenError
			);
			await expect(t.projectAdmin.setManagers({ actor: admin, project: hidden, managers: ['dj'] })).rejects.toThrow(
				/DIDs/
			);
			const crowd = Array.from({ length: 11 }, (_, i) => `did:plc:m${i}`);
			await expect(t.projectAdmin.setManagers({ actor: admin, project: hidden, managers: crowd })).rejects.toThrow(
				/at most 10/
			);
			const managed = await t.projectAdmin.setManagers({ actor: admin, project: hidden, managers: [DJ, DJ, PROMOTER] });
			expect(managed.managers).toEqual([DJ, PROMOTER]);
			expect((await t.projects.managedBy(PROMOTER)).map((p) => p.uri)).toEqual([project.uri]);
			expect((await t.audit.list({ subject: project.uri, outcome: 'denied' })).map((e) => e.action)).toEqual([
				'project.managers'
			]);
		});

		it('keeps, replaces, or removes the avatar on direct edits, and uploads tracklists', async () => {
			const admin = await t.viewer(ADMIN);
			const png = (n: number) => ({ bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, n]), mimeType: 'image/png' });
			const project = await t.projectAdmin.create({ actor: admin, profile: profile('Pictured'), avatar: png(1) });
			const first = project.profile.avatar?.ref.$link;
			expect(project.avatarUrl).toBe(`/media/${ROOT}/${first}`);

			const kept = await t.projectAdmin.update({
				actor: admin,
				project,
				profile: profile('Pictured', { tagline: 'New' })
			});

			expect(kept.profile.avatar?.ref.$link).toBe(first);

			const replaced = await t.projectAdmin.update({
				actor: admin,
				project: kept,
				profile: kept.profile,
				avatar: png(2)
			});

			expect(replaced.profile.avatar?.ref.$link).not.toBe(first);

			const removed = await t.projectAdmin.update({
				actor: admin,
				project: replaced,
				profile: profile('Pictured'),
				removeAvatar: true
			});

			expect(removed.avatarUrl).toBeNull();

			const mixes = [
				{ title: 'Plain', url: 'https://mixes.test/plain' },
				{ title: 'Listed', url: 'https://mixes.test/listed' }
			];

			const taped = await t.projectAdmin.create({
				actor: admin,
				profile: profile('Taped', { mixes }),
				tracklists: [undefined, { bytes: new TextEncoder().encode('{}'), mimeType: 'application/json' }]
			});

			expect(taped.profile.mixes?.map((mix) => mix.tracklist?.mimeType)).toEqual([undefined, 'application/json']);
		});
	});

	describe('StaffService', () => {
		it('grants, lists, and revokes roles with safety rails', async () => {
			const admin = await t.viewer(ADMIN);
			expect(await t.staff.roles(ADMIN)).toEqual(['admin']);
			expect(await t.staff.roles(MOD)).toEqual(['moderator']);
			const members = await t.staff.list();
			expect(members.map((m) => [m.did, m.role, m.bootstrap])).toEqual([
				[ADMIN, 'admin', true],
				[MOD, 'moderator', false]
			]);
			expect(t.net.spaces.get(t.spaces.audit)?.members.get(MOD)).toEqual({ read: true, write: true });
			await expect(t.staff.grant(await t.viewer(MOD), DJ, 'admin')).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.staff.grant(admin, ADMIN, 'moderator')).rejects.toBeInstanceOf(UserError);
			await expect(t.staff.revoke(admin, ADMIN)).rejects.toThrow(/ADMIN_DIDS/);
			await expect(t.staff.revoke(admin, DJ)).rejects.toThrow(/not staff/);
			await t.staff.revoke(admin, MOD);
			expect(await t.staff.roles(MOD)).toEqual([]);
			expect(t.net.spaces.get(t.spaces.moderation)?.members.has(MOD)).toBe(false);
			expect((await t.audit.list({ action: 'role' })).map((e) => e.action)).toEqual(['role.revoke', 'role.grant']);
		});
	});
});
