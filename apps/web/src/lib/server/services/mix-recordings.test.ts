import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import type { Mix, PerformerSection, ProjectProfile, ProjectView } from '#lib/types.ts';
import { silentLogger } from '../logger';
import { PlyrClient } from '../plyr';
import { createTestServices, ROOT } from '../testing/core';
import { withRecordings } from './mix-recordings';
import { ProjectService } from './projects';

const ADMIN = 'did:plc:admin';

const DJ = 'did:plc:dj';

const STRANGER = 'did:plc:stranger';

const CID = 'bafyreihrc5vnkuv5mfz3szvu4bfrtucsxvpu5ms7thsuyfwexmx5gpoyzm';

const OTHER_CID = 'bafyreiaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

const track = (did: string, rkey = '3plyr') => ({ uri: `at://${did}/fm.plyr.track/${rkey}`, cid: CID });

const plyrLink = (id: number) => `https://plyr.fm/track/${id}`;

const PLYR = plyrLink(1567);

const SOUNDCLOUD = 'https://soundcloud.com/neon/tidal-hours';

const down = () => new Response('down', { status: 500 });

/** plyr.fm's answer for a track that names `record` as its own. */
const named = (record: { uri: string | null; cid: string | null }) => () =>
	Response.json({ id: 1567, title: 'Tidal Hours', atproto_record_uri: record.uri, atproto_record_cid: record.cid });

/** A plyr.fm answering each track ID from `first`, or as `answer` sets, and 404ing any other, counting what it's asked. */
function plyr(first: Record<string, () => Response>) {
	const answers = new Map(Object.entries(first));
	const asked: string[] = [];

	const client = new PlyrClient(silentLogger, async (input) => {
		const { pathname } = new URL(input instanceof Request ? input.url : input);
		asked.push(pathname);

		return answers.get(pathname.replace('/tracks/', ''))?.() ?? new Response('{}', { status: 404 });
	});

	return { client, asked, answer: (id: number, response: () => Response) => void answers.set(String(id), response) };
}

const performer = (mixes: Mix[]): PerformerSection => ({ genres: ['house'], mixes });

const mix = (url: string, extra: Partial<Mix> = {}): Mix => ({ title: 'Tidal Hours', url, ...extra });

describe('withRecordings', () => {
	it("points a plyr.fm mix at its track's record in their repo", async () => {
		const { client } = plyr({ 1567: named(track(DJ)) });

		const linked = await withRecordings(performer([mix(PLYR), mix(SOUNDCLOUD)]), undefined, [DJ], client);

		expect(linked.mixes).toEqual([mix(PLYR, { recording: track(DJ) }), mix(SOUNDCLOUD)]);
	});

	it("links no record by someone else, of another kind, or that plyr.fm can't name", async () => {
		for (const record of [
			track(STRANGER),
			{ uri: `at://${DJ}/app.bsky.feed.post/3plyr`, cid: CID },
			{ uri: track(DJ).uri, cid: 'not a cid' },
			{ uri: track(DJ).uri, cid: null }
		].map(named)) {
			const { client } = plyr({ 1567: record });

			expect((await withRecordings(performer([mix(PLYR)]), undefined, [DJ], client)).mixes).toEqual([mix(PLYR)]);
		}
	});

	it("keeps a link's published recording without asking plyr.fm, unless its DJ left", async () => {
		const { client, asked } = plyr({ 1567: named({ ...track(DJ), cid: OTHER_CID }) });
		const published = performer([mix(PLYR, { recording: track(DJ) })]);

		expect((await withRecordings(performer([mix(PLYR, { title: 'Renamed' })]), published, [DJ], client)).mixes).toEqual(
			[mix(PLYR, { title: 'Renamed', recording: track(DJ) })]
		);
		expect(asked).toEqual([]);

		expect((await withRecordings(performer([mix(PLYR)]), published, [STRANGER], client)).mixes).toEqual([mix(PLYR)]);
	});

	it("links none when plyr.fm can't answer", async () => {
		const { client } = plyr({ 1567: down });

		expect((await withRecordings(performer([mix(PLYR)]), undefined, [DJ], client)).mixes).toEqual([mix(PLYR)]);
	});

	it('decides every recording itself, whatever the section it gets says', async () => {
		const { client, asked } = plyr({});
		const claimed = performer([mix(SOUNDCLOUD, { recording: track(DJ) }), mix(PLYR, { recording: track(DJ) })]);

		expect((await withRecordings(claimed, undefined, [DJ], client)).mixes).toEqual([mix(SOUNDCLOUD), mix(PLYR)]);
		expect((await withRecordings(claimed, undefined, [DJ], undefined)).mixes).toEqual([mix(SOUNDCLOUD), mix(PLYR)]);
		expect(asked).toEqual(['/tracks/1567']);
	});

	it('leaves a section without mixes alone', async () => {
		const bare = { genres: ['house'] };

		expect(await withRecordings(bare, undefined, [DJ], plyr({}).client)).toBe(bare);
	});
});

describe('saving a plyr.fm mix', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let answer: ReturnType<typeof plyr>['answer'];
	let asked: string[];

	beforeEach(async () => {
		const fake = plyr({ 1567: named(track(DJ)) });
		answer = fake.answer;
		asked = fake.asked;
		t = await createTestServices({ admins: [ADMIN], capable: [DJ], plyr: fake.client });
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	/** Saves DJ's profile with `mixes`, and reads them from the record in their repo. */
	const saveProfile = async (mixes: Mix[]) => {
		const saved = () => t.net.records.get(`${DJ}|${COLLECTION.profile}|self`);

		await t.profiles.save(await t.viewer(DJ), {
			basics: { name: 'Neon Tide' },
			performer: performer(mixes),
			avatar: 'keep',
			swap: saved()?.cid ?? null
		});

		return saved()!.value;
	};

	it("writes the track's record into the DJ's profile, and asks plyr.fm only for a link it doesn't have", async () => {
		expect(await saveProfile([mix(PLYR)])).toHaveProperty('performer.mixes', [mix(PLYR, { recording: track(DJ) })]);
		expect(asked).toEqual(['/tracks/1567']);

		answer(1567, named({ ...track(DJ), cid: OTHER_CID }));
		answer(2024, named(track(DJ, '3later')));

		expect(await saveProfile([mix(plyrLink(2024)), mix(PLYR, { title: 'Renamed' })])).toHaveProperty(
			'performer.mixes',
			[mix(plyrLink(2024), { recording: track(DJ, '3later') }), mix(PLYR, { title: 'Renamed', recording: track(DJ) })]
		);
		expect(asked).toEqual(['/tracks/1567', '/tracks/2024']);
	});

	it("saves the profile while plyr.fm is down, keeping the recordings it has, and never links another DJ's", async () => {
		await saveProfile([mix(PLYR)]);
		answer(1567, down);
		answer(2024, down);
		answer(3000, named(track(STRANGER)));

		expect(await saveProfile([mix(PLYR), mix(plyrLink(2024)), mix(plyrLink(3000))])).toHaveProperty('performer.mixes', [
			mix(PLYR, { recording: track(DJ) }),
			mix(plyrLink(2024)),
			mix(plyrLink(3000))
		]);
	});
});

describe('publishing a plyr.fm mix on a project', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let project: ProjectView;

	const profile = (mixes: Mix[]): ProjectProfile => ({
		name: 'Neon Tide',
		kind: 'solo',
		genres: ['house'],
		location: { city: 'Berlin', country: 'DE' },
		mixes
	});

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN] });
		project = await t.projectAdmin.create({ actor: await t.viewer(ADMIN), profile: profile([]), managers: [DJ] });
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	it("writes the track's record into the project's record", async () => {
		const projects = new ProjectService(t.core, t.directory, 0, undefined, plyr({ 1567: named(track(DJ)) }).client);

		const { project: published, changes } = await projects.publish({
			existing: project,
			profile: profile([mix(PLYR)]),
			managers: [DJ],
			status: 'active',
			createdBy: ADMIN
		});

		expect(published.profile.mixes).toEqual([mix(PLYR, { recording: track(DJ) })]);
		expect(t.net.records.get(`${ROOT}|${COLLECTION.project}|${project.rkey}`)?.value).toMatchObject({
			profile: { mixes: [{ url: PLYR, recording: track(DJ) }] }
		});
		expect(changes.map((change) => change.field)).toContain('profile.mixes[0].recording');
	});
});
