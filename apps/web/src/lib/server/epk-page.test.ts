import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION, EPK_CONTENT_KEY } from '#lib/nsid.ts';
import { HappyViewError } from './happyview/client';
import {
	describeConflicts,
	editorPhotos,
	formFields,
	loadEditor,
	managedKit,
	requireManaging,
	saveDraftForm
} from './epk-page';
import { ROOT } from './testing/core';
import { listedDj } from './testing/performers';
import { ADMIN, CODJ, DJ, pressKitServices, STRANGER, values } from './testing/press-kits';

function png(width: number, height: number, name: string): File {
	const ihdr = Buffer.alloc(25);
	ihdr.writeUInt32BE(13, 0);
	ihdr.write('IHDR', 4);
	ihdr.writeUInt32BE(width, 8);
	ihdr.writeUInt32BE(height, 12);
	ihdr[16] = 8;
	ihdr[17] = 2;

	return new File(
		[Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), ihdr, deflateSync(Buffer.from(name))])],
		name,
		{ type: 'image/png' }
	);
}

describe('press kit pages', () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;
	const url = new URL('https://x.test/dashboard');

	beforeEach(async () => {
		f = await pressKitServices();
	});
	afterEach(async () => {
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	const locals = async (did: string | null) => ({
		viewer: did ? await f.t.viewer(did) : null,
		app: { teams: f.t.teams }
	});

	/** What a page helper resolves to, or the HTTP error it throws. */
	const outcome = <T>(promise: Promise<T>) =>
		promise.then(
			(value) => value,
			(cause: unknown) => cause
		);

	const managing = async (did: string) => requireManaging(await locals(did), url, f.team);

	it('lets in only the people who manage the press kits, sending anyone signed out to sign in', async () => {
		expect(await managing(CODJ)).toMatchObject({ viewer: { did: CODJ }, team: { uri: f.team.uri } });
		expect(await outcome(managing(STRANGER))).toMatchObject({ status: 403 });
		expect(await outcome(managing(ADMIN))).toMatchObject({ status: 403 });
		expect(await outcome(requireManaging(await locals(null), url, f.team))).toMatchObject({
			status: 303,
			location: '/login?next=%2Fdashboard'
		});
	});

	it('passes on a failure to read who manages the press kits', async () => {
		const down = new HappyViewError(503, 'down');
		const teams = { assertActs: () => Promise.reject(down) };

		expect(await outcome(requireManaging({ viewer: await f.t.viewer(CODJ), app: { teams } }, url, f.team))).toBe(down);
	});

	it("opens a press kit of the performer someone manages, and nobody else's", async () => {
		const epk = await f.publish(DJ);

		expect(await managedKit(f.t.epks, await managing(CODJ), epk.rkey)).toMatchObject({ epk: { uri: epk.uri } });
		expect(await outcome(managedKit(f.t.epks, await managing(CODJ), 'missing'))).toMatchObject({ status: 404 });

		// CODJ's own press kits, as another DJ.
		await listedDj(f.t, ADMIN, CODJ, { name: 'Elsewhere' });
		const elsewhere = await f.t.teams.ensureDjSpace(await f.t.viewer(CODJ), CODJ);
		const other = await requireManaging(await locals(CODJ), url, (await f.t.teams.byUri(elsewhere.uri))!);
		expect(await outcome(managedKit(f.t.epks, other, epk.rkey))).toMatchObject({ status: 404 });
	});

	it("opens the editor on the viewer's draft over the published press kit, and lists the others' drafts", async () => {
		const epk = await f.publish(DJ);
		const editor = async (did: string, rkey = epk.rkey) => outcome(loadEditor(f.t.epks, await managing(did), rkey));

		await f.t.epks.drafts.save(await f.t.viewer(CODJ), f.team, {
			rkey: epk.rkey,
			cid: epk.cid,
			values: values({ title: 'Clubs 2027' })
		});

		expect(await editor(DJ)).toMatchObject({
			draft: null,
			fields: { title: 'Clubs' },
			others: [{ author: { did: CODJ } }]
		});
		expect(await editor(CODJ)).toMatchObject({
			draft: { status: 'current' },
			fields: { title: 'Clubs 2027', content: { techRider: '2x CDJ-3000' } },
			others: []
		});

		// A new press kit's draft has nothing to show anyone but its author.
		const fresh = await f.t.epks.drafts.save(await f.t.viewer(CODJ), f.team, {
			values: values({ title: 'Festivals' })
		});

		expect(await editor(CODJ, fresh!.rkey)).toMatchObject({ epk: null, fields: { title: 'Festivals' } });
		expect(await editor(DJ, fresh!.rkey)).toMatchObject({ status: 404 });
	});

	it("saves the form as the viewer's draft, uploading new photos to their repo, without publishing", async () => {
		const epk = await f.publish(DJ);
		const form = new FormData();
		form.set('cid', epk.cid);
		form.set('title', 'Clubs 2027');
		form.append('newPhotos', png(3200, 1800, 'wide.png'));
		form.set('newPhotoVisibility', 'private');
		form.set('newPhotoCredit', 'Mara Okafor');
		form.set('cardColors', 'own');
		form.set('cardBackground', '#1f3a5f');
		form.set('cardAccent', '#f2a541');

		const draft = await saveDraftForm(f.t.epks, await managing(CODJ), form, [], epk.rkey);

		expect(draft).toMatchObject({
			author: { did: CODJ },
			fields: expect.arrayContaining(['title', 'cardColors', 'content.photos'])
		});
		expect(draft!.changes.cardColors).toEqual({ background: '#1f3a5f', accent: '#f2a541' });
		const [photo] = draft!.changes.content!.photos!;
		expect(photo).toMatchObject({
			alt: 'Neon Tide, press photo',
			credit: 'Mara Okafor',
			aspectRatio: { width: 3200, height: 1800 }
		});
		expect(f.t.net.blobHolders.get(photo.image.ref.$link)).toEqual(new Set([CODJ]));
		expect(f.t.net.records.get(`${ROOT}|${COLLECTION.epk}|${epk.rkey}`)?.value.title).toBe('Clubs');
		expect(f.t.net.spaceRecords.has(`${epk.space}|${ROOT}|${COLLECTION.epkContent}|${EPK_CONTENT_KEY}`)).toBe(true);

		const editor = await loadEditor(f.t.epks, await managing(CODJ), epk.rkey);
		expect(editorPhotos(editor).map((entry) => entry.alt)).toEqual(['Neon Tide, press photo']);
	});

	it('puts a new photo in the public part unless asked, without a credit or a size it has none of', async () => {
		const form = new FormData();
		form.set('title', 'Festivals');
		form.append('newPhotos', png(0, 0, 'blank.png'));

		const draft = await saveDraftForm(f.t.epks, await managing(CODJ), form, []);

		expect(draft!.changes.photos).toEqual([{ image: expect.any(Object), alt: 'Neon Tide, press photo' }]);
		expect(draft!.changes.content?.photos).toBeUndefined();
	});

	it('writes conflicts out field by field, and reads back only the fields a draft can change', () => {
		const access = values().access!;

		expect(
			describeConflicts([
				{ field: 'headline', published: 'Theirs', previous: 'Old', draft: 'Mine' },
				{
					field: 'content.contact',
					published: { email: 'a@b.c', phone: '1' },
					previous: undefined,
					draft: { email: 'd@e.f' }
				},
				{ field: 'mixes', published: [{ title: 'One', url: 'https://x.test/1' }], previous: [], draft: undefined },
				{
					field: 'photos',
					published: [{ image: { $type: 'blob', ref: { $link: 'bafy' }, mimeType: 'image/png', size: 1 }, alt: 'A' }],
					previous: undefined,
					draft: undefined
				},
				{ field: 'access', published: access, previous: { ...access, anyone: 'none' }, draft: undefined },
				{
					field: 'content.mixes',
					published: [
						{ title: 'One', url: 'https://x.test/1' },
						{ title: 'Two', url: 'https://x.test/2' }
					],
					previous: undefined,
					draft: undefined
				},
				{
					field: 'content.quotes',
					published: [
						{ text: 'Relentless.', source: 'Mixmag' },
						{ text: 'Rare.', source: 'RA' }
					],
					previous: undefined,
					draft: undefined
				},
				{
					field: 'access',
					published: { bookedWith: 'auto', following: 'none', promoters: 'none', anyone: 'none' },
					previous: undefined,
					draft: undefined
				},
				{
					field: 'cardColors',
					published: { background: '#1f3a5f', accent: '#f2a541' },
					previous: undefined,
					draft: { background: '#202020', accent: '#40c0ff' }
				}
			])
		).toEqual([
			{ field: 'headline', label: 'Headline', published: 'Theirs', previous: 'Old', draft: 'Mine' },
			{ field: 'content.contact', label: 'Contact', published: 'a@b.c · 1', previous: 'Empty', draft: 'd@e.f' },
			{ field: 'mixes', label: 'Mixes for everyone', published: 'One', previous: 'Empty', draft: 'Empty' },
			{ field: 'photos', label: 'Photos for everyone', published: '1 photo', previous: 'Empty', draft: 'Empty' },
			{
				field: 'access',
				label: 'Who can ask',
				published: 'You approve everyone',
				previous: 'Only promoters can ask',
				draft: 'Empty'
			},
			{ field: 'content.mixes', label: 'Mixes on request', published: 'One, Two', previous: 'Empty', draft: 'Empty' },
			{ field: 'content.quotes', label: 'Press quotes', published: '2 quotes', previous: 'Empty', draft: 'Empty' },
			{ field: 'access', label: 'Who can ask', published: 'Your own mix', previous: 'Empty', draft: 'Empty' },
			{
				field: 'cardColors',
				label: 'Card colors',
				published: '#1f3a5f / #f2a541',
				previous: 'Empty',
				draft: '#202020 / #40c0ff'
			}
		]);

		const form = new FormData();

		for (const value of ['title', 'content.bio', 'performer', '__proto__']) form.append('overwrite', value);
		expect(formFields(form, 'overwrite')).toEqual(['title', 'content.bio']);
	});
});
