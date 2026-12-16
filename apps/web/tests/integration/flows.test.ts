import { Agent } from '@atproto/api';
import { isRedirect } from '@sveltejs/kit';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_DJ_PROFILE, DEMO_DJ_SETS } from '../../scripts/seed-data.ts';
import { ACCESS_PRESETS, type EpkFields } from '../../src/lib/epk.ts';
import { sampleReport } from '../../src/lib/mix/sample.ts';
import { USERINPUT } from '../../src/lib/bug-report.ts';
import {
	BSKY_FOLLOW,
	BSKY_PROFILE,
	CALENDAR_EVENT,
	COLLECTION,
	REQUEST_INDEX,
	SPACE_TYPE,
	VERIFICATION
} from '../../src/lib/nsid.ts';
import { grantsAll, SCOPES } from '../../src/lib/server/atproto/oauth.ts';
import { AgentRepoClient, memberSpacePolicy, type RepoClient } from '../../src/lib/server/atproto/repo-client.ts';
import { ROOT_SPACE_POLICIES } from '../../src/lib/server/bootstrap.ts';
import { ForbiddenError, NotFoundError, ReauthError, UserError } from '../../src/lib/server/core.ts';
import type { ShowEdit } from '../../src/lib/server/services/shows.ts';
import { parseSpaceUri, plannerSpace, spaceUri } from '../../src/lib/server/atproto/spaces.ts';
import { silentLogger } from '../../src/lib/server/logger.ts';
import { performerUri } from '../../src/lib/server/performer-uri.ts';
import type { ProfileInput } from '../../src/lib/server/services/profiles.ts';
import { BERLIN, BERLIN_POINT } from '../../src/lib/server/testing/performers.ts';
import { flagsOff } from '../../src/lib/testing/flags.ts';
import type { PerformerSection } from '../../src/lib/types.ts';
import { load as adminAudit } from '../../src/routes/admin/audit/+page.server.ts';
import { load as adminAuditEntry } from '../../src/routes/admin/audit/[id]/+page.server.ts';
import { load as adminOverview } from '../../src/routes/admin/+page.server.ts';
import { load as adminRequest } from '../../src/routes/admin/requests/[did]/[rkey]/+page.server.ts';
import { load as adminRequests } from '../../src/routes/admin/requests/+page.server.ts';
import { load as adminSpace } from '../../src/routes/admin/spaces/[kind]/[skey]/+page.server.ts';
import { load as adminSpaces } from '../../src/routes/admin/spaces/+page.server.ts';
import { GET as oauthCallback } from '../../src/routes/oauth/callback/+server.ts';
import { POST as requestIndex } from '../../src/routes/xrpc/computer.localnetwork.directory.requestIndex/+server.ts';
import { TestNetwork } from './network.ts';

/** A performer section that plays techno and electro, for the emerging fee level, at peak time. */
const section = (overrides: PerformerSection = {}): PerformerSection => ({
	genres: ['techno', 'electro'],
	fees: [{ tier: 'emerging' }],
	setTypes: ['peak'],
	...overrides
});

/** A first profile named `name` in Berlin, with `performer` as its DJ section, taking inquiries. */
const profile = (
	name: string,
	performer: PerformerSection = section(),
	extra: Partial<ProfileInput> = {}
): ProfileInput => ({
	basics: { name, location: BERLIN },
	performer,
	takesInquiries: true,
	avatar: 'keep',
	swap: null,
	...extra
});

describe('Local Network on a real atproto spaces network', () => {
	let net: TestNetwork;

	beforeAll(async () => {
		net = await TestNetwork.create(['ada', 'milo', 'neon', 'pat', 'lee', 'remy', 'kai', 'sol', 'fan'], {
			admins: ['ada'],
			oauth: ['remy', 'fan']
		});
	});
	afterAll(async () => {
		await net?.close();
	});

	/** Everything the app requests except blob uploads. */
	const withoutBlobs = () =>
		net.app.oauth.scopes.full
			.split(' ')
			.filter((scope) => !scope.startsWith('blob'))
			.join(' ');

	it('bootstraps the root spaces with the intended policies', async () => {
		const root = await net.app.core.root();

		const policies = new Map(Object.entries(ROOT_SPACE_POLICIES));

		for (const [name, uri] of Object.entries(net.app.spaces)) {
			const space = await root.getSpace(uri);
			expect(space?.policy).toEqual(policies.get(name));
		}

		const bootstrap = await net.app.audit.list({ action: 'system' });
		expect(bootstrap.map((entry) => entry.action)).toContain('system.bootstrap');
	});

	it('lets an admin grant a moderator role, stored in the staff space and mirrored to member lists', async () => {
		const ada = await net.viewer('ada');
		await net.app.staff.grant(ada, net.user('milo').did, 'moderator', 'Weekend shifts');
		expect(await net.app.staff.roles(net.user('milo').did)).toEqual(['moderator']);
		const root = await net.app.core.root();

		const role = await root.getSpaceRecord({
			space: net.app.spaces.staff,
			repo: net.rootDid,
			collection: COLLECTION.staffRole,
			rkey: net.user('milo').did
		});

		expect(role?.value).toMatchObject({ subject: net.user('milo').did, role: 'moderator', grantedBy: ada.did });
		const members = await root.listMembers(net.app.spaces.moderation);
		expect(members).toContainEqual({ did: net.user('milo').did, read: true, write: true });
	});

	let listRequestUri = '';
	/** Neon as a DJ: their profile, which their listing and shows name. */
	let djUri = '';

	it("files a DJ's list request in their own repo inside the moderation space", async () => {
		const neon = await net.viewer('neon');
		await net.app.profiles.save(neon, profile('Neon Tide', section({ tagline: 'Electro for night owls' })));
		const own = (await net.app.profiles.get(neon.did))!;
		djUri = performerUri(net.rootDid, { kind: 'dj', did: neon.did });
		expect(own.uri).toBe(djUri);

		const request = await net.app.requests.submit({
			actor: neon,
			kind: 'list',
			listing: { subject: own.uri, cid: own.cid },
			message: 'First listing!'
		});

		listRequestUri = request.uri;
		expect(request.repoDid).toBe(neon.did);
		expect(request.status).toBe('pending');

		const filed = await net.user('neon').client.getSpaceRecord({
			space: net.app.spaces.moderation,
			repo: neon.did,
			collection: COLLECTION.request,
			rkey: request.rkey
		});

		expect(filed?.value).toMatchObject({ kind: 'list', listing: { subject: djUri, cid: own.cid } });
		// Other members cannot read it from their PDS sessions.
		await expect(
			net.user('pat').client.listSpaceRecords({ space: net.app.spaces.moderation, repo: neon.did })
		).rejects.toBeTruthy();
	});

	it('refuses reviews by non-staff (audited as denied) and by the requester', async () => {
		const pat = await net.viewer('pat');
		await expect(
			net.app.requests.decide({ actor: pat, uri: listRequestUri, outcome: 'approved' })
		).rejects.toBeInstanceOf(ForbiddenError);
		const denied = await net.app.audit.list({ actor: pat.did, outcome: 'denied' });
		expect(denied).toHaveLength(1);
		await expect(
			net.app.requests.decide({ actor: await net.viewer('neon'), uri: listRequestUri, outcome: 'approved' })
		).rejects.toBeInstanceOf(ForbiddenError);
		await expect(
			net.app.requests.decide({ actor: await net.viewer('milo'), uri: listRequestUri, outcome: 'rejected' })
		).rejects.toBeInstanceOf(UserError);
	});

	it("refuses the staff console's page data to non-staff in each load, not only in the layout", async () => {
		// A data request still runs page loads when the layout refuses, so each load checks for itself.
		const pat = await net.viewer('pat');
		const url = new URL('http://localhost/admin');

		const event = {
			params: { id: '1', kind: 'performer', skey: 'x', rkey: 'x' },
			url,
			locals: { app: net.app, viewer: pat, log: silentLogger, flags: flagsOff }
		};

		for (const load of [
			adminOverview,
			adminAudit,
			adminAuditEntry,
			adminSpaces,
			adminSpace,
			adminRequests,
			adminRequest
		])
			await expect(load(event)).rejects.toMatchObject({ status: 403 });
	});

	it("lists the DJ from the root's account when a moderator approves, and keeps their booking details for the root", async () => {
		const milo = await net.viewer('milo');
		const neon = await net.viewer('neon');

		const decided = await net.app.requests.decide({
			actor: milo,
			uri: listRequestUri,
			outcome: 'approved',
			reason: 'Welcome!'
		});

		expect(decided.status).toBe('approved');
		expect(await net.app.djListings.get(neon.did)).toMatchObject({ request: listRequestUri });

		const root = await net.app.core.root();
		const published = await root.getRecord({ collection: COLLECTION.listingProfile, rkey: neon.did });
		expect(published?.value).toMatchObject({ subject: neon.did, request: listRequestUri });

		// What only the people who answer their bookings read, in a space only the root is in.
		const team = await net.app.teams.ensureDjSpace(neon, neon.did);
		await net.app.bookingDetails.save(neon, team, { bookingEmail: 'bookings@neontide.test', techRider: '2x CDJ' });

		const details = await root.getSpaceRecord({
			space: spaceUri(net.rootDid, SPACE_TYPE.bookingDetails, team.key!),
			repo: net.rootDid,
			collection: COLLECTION.performerDetails,
			rkey: 'self'
		});

		expect(details?.value).toMatchObject({ details: { bookingEmail: 'bookings@neontide.test' } });
		expect(await net.app.bookingDetails.read(neon, team)).toMatchObject({ details: { techRider: '2x CDJ' } });
		expect(await net.app.bookingDetails.read(await net.viewer('pat'), team)).toBeNull();
	});

	it('writes every audit entry twice (actor repo + chained root copy) and verifies them via sync', async () => {
		await net.settle();
		const entries = await net.app.audit.list({ limit: 500 });

		const neonSubmit = entries.find(
			(entry) => entry.action === 'request.submit' && entry.actorDid === net.user('neon').did
		)!;

		expect(neonSubmit.actorUri).toContain(`/${net.user('neon').did}/${COLLECTION.auditEntry}/${neonSubmit.id}`);
		expect(neonSubmit.rootUri).toContain(`/${net.rootDid}/${COLLECTION.auditEntry}/${neonSubmit.id}`);
		expect(neonSubmit.actorStatus).toBe('verified');
		expect(neonSubmit.rootStatus).toBe('verified');
		const approval = entries.find((entry) => entry.action === 'request.approve')!;
		expect(approval.actorDid).toBe(net.user('milo').did);
		expect(approval.actorStatus).toBe('verified');
		expect(await net.app.audit.verifyChain()).toMatchObject({ ok: true });
		expect(await net.app.audit.stats()).toMatchObject({ pending: 0, failed: 0 });
	});

	it('handles claims on an unclaimed DJ, requested changes, and revisions', async () => {
		const pat = await net.viewer('pat');
		const lee = await net.viewer('lee');

		// A party's host puts a DJ who isn't here yet on its lineup, and that DJ claims them.
		const party = await net.app.parties.start(lee, {
			basics: { name: 'Rooftop Nights' },
			avatar: 'keep',
			publish: true
		});

		const { dj } = await net.app.unclaimedDjs.add(lee, party, {
			name: 'DJ Pat',
			links: ['https://soundcloud.com/djpat']
		});

		const claim = await net.app.requests.submit({
			actor: pat,
			kind: 'claim',
			performer: dj.uri,
			claim: { relationship: 'self', evidence: "It's me; check the bio link", links: ['https://example.test/bio'] }
		});

		await expect(
			net.app.requests.submit({
				actor: pat,
				kind: 'claim',
				performer: dj.uri,
				claim: { relationship: 'self', evidence: 'again' }
			})
		).rejects.toBeInstanceOf(UserError);
		const ada = await net.viewer('ada');
		await net.app.requests.decide({
			actor: ada,
			uri: claim.uri,
			outcome: 'changesRequested',
			reason: 'Add a link from their own account'
		});
		expect((await net.app.requests.get(claim.uri))?.status).toBe('changes_requested');
		await net.app.requests.revise(pat, claim.uri, {
			claim: { relationship: 'self', evidence: 'Link added on my SoundCloud' }
		});
		expect((await net.app.requests.get(claim.uri))?.status).toBe('pending');
		await net.app.requests.decide({ actor: ada, uri: claim.uri, outcome: 'approved' });
		expect((await net.app.unclaimedDjs.byUri(dj.uri))?.claimedBy).toBe(pat.did);

		const trail = await net.app.audit.list({ subject: claim.uri });
		expect(trail.map((entry) => entry.action)).toEqual(
			expect.arrayContaining(['request.submit', 'request.update', 'request.approve'])
		);
		expect((await net.app.audit.list({ subject: party })).map((entry) => entry.action)).toContain('performer.add');
	});

	it("searches and matches through HappyView's index", async () => {
		// Berlin's point, as the city search writes it, which the directory measures distances from.
		await net.app.points.record([{ label: 'Berlin', city: 'Berlin', country: 'DE', ...BERLIN_POINT }]);
		await expect.poll(() => net.app.points.pointOf(BERLIN), { timeout: 10_000 }).toEqual(BERLIN_POINT);
		const near = { lat: 52.52, lng: 13.405 };
		const found = await net.app.performers.search({ q: 'night owls', near, genres: ['electro'] });
		expect(found.items.map((result) => result.dj.profile.uri)).toEqual([djUri]);
		expect(found.items[0].kind === 'dj' && found.items[0].dj.distanceKm).toBeLessThan(1);

		const [best] = await net.app.performers.match({
			location: near,
			radiusKm: 25,
			genres: ['electro'],
			budgetTier: 'emerging'
		});

		expect(best.candidate).toMatchObject({ kind: 'dj', dj: { profile: { uri: djUri } } });
		expect(best.reasons).toEqual(['Plays electro', 'Local', 'Fits budget']);
	});

	it('lets a DJ signed in with OAuth put a mix tracklist on their profile, uploaded from their own session', async () => {
		const remy = await net.viewer('remy');
		const mixes = [{ title: 'Warehouse', url: 'https://mixes.test/warehouse' }];

		const tracklists = [
			{ bytes: new TextEncoder().encode(JSON.stringify(sampleReport)), mimeType: 'application/json' }
		];

		await net.app.profiles.save(remy, profile('Tape Deck', section({ mixes }), { tracklists }));
		const tracklist = (await net.app.profiles.get(remy.did))?.record.performer?.mixes?.[0]?.tracklist;
		expect(tracklist?.mimeType).toBe('application/json');

		const blob = await fetch(
			`${net.pds.url}/xrpc/com.atproto.sync.getBlob?did=${remy.did}&cid=${tracklist!.ref.$link}`
		);

		expect(blob.status).toBe(200);
		expect(JSON.parse(await blob.text()).plays).toHaveLength(sampleReport.plays.length);
	});

	it('lets anyone follow a DJ and the DJ announce shows, listed through HappyView', async () => {
		const followed = (await net.app.profiles.get(net.user('neon').did))!;
		const neon = await net.viewer('neon');
		const pat = await net.viewer('pat');
		const year = new Date().getUTCFullYear() + 1;
		const tresor = { city: 'Berlin', country: 'DE', latE6: 52_510_000, lngE6: 13_420_000 };
		const input = { name: 'Night Owls', date: `${year}-11-07`, start: '23:00', end: '06:00', location: tresor };

		await net.app.follows.follow(pat, followed);
		expect(await net.app.follows.state(followed, pat.did)).toEqual({ followers: 1, following: true });

		// Writes reach HappyView over Jetstream, and each waits until HappyView serves it.
		const ref = await net.app.shows.save(neon, djUri, { ...input, venue: 'Tresor', cancelled: false });
		const listed = await net.app.shows.forPerformer(djUri);
		expect(listed.map((show) => [show.uri, show.event.startsAt])).toEqual([[ref.uri, `${year}-11-07T23:00:00+01:00`]]);

		const hamburg = { lat: 53.55, lng: 9.99 };
		const following = await net.app.shows.upcoming({ follower: pat.did, near: hamburg, sort: 'distance' });
		expect(following.items.map((show) => show.uri)).toEqual([ref.uri]);
		expect(following.items[0].distanceKm).toBeGreaterThan(250);
		expect((await net.app.shows.upcoming({ near: hamburg, radiusKm: 50 })).items).toEqual([]);

		// The show pins the event's CID, worked out by the app the way the PDS does.
		expect(await net.app.shows.edited(neon.did, listed)).toEqual([]);

		// The edit form reads the show and its event back from HappyView, which got the event too, and carries the
		// versions it shows for the save to swap on.
		const rkey = ref.uri.split('/').at(-1)!;

		const open = async (): Promise<ShowEdit> => {
			const values = await net.app.shows.values(neon, djUri, rkey);

			return { rkey, showCid: values?.showCid ?? '', eventCid: values?.eventCid || null };
		};

		expect(await net.app.shows.values(neon, djUri, rkey)).toMatchObject({ name: 'Night Owls', venue: 'Tresor' });
		const form = await open();
		expect(form.showCid).toBe(ref.cid);

		// Another calendar app changes the event in Neon's repo, and once HappyView has it the dashboard can tell Neon.
		const user = net.user('neon');
		const own = user.client;

		const changeEvent = async (fields: Record<string, string>) => {
			const event = await own.getRecord({ collection: CALENDAR_EVENT, rkey });
			await own.putRecord({ collection: CALENDAR_EVENT, rkey, record: { ...event!.value, ...fields } });
		};

		await changeEvent({ name: 'Night Owls (sold out)' });
		await expect.poll(() => net.app.shows.edited(neon.did, listed), { timeout: 10_000 }).toEqual([ref.uri]);
		expect(await net.app.shows.values(neon, djUri, rkey)).toMatchObject({ name: 'Night Owls (sold out)' });

		// The form opened before that change doesn't save over it, though HappyView has it now.
		const edit = { ...input, name: 'Night Owls (sold out)', venue: 'Tresor', cancelled: false };
		const sold = await own.getRecord({ collection: CALENDAR_EVENT, rkey });
		await expect(net.app.shows.save(neon, djUri, edit, form)).rejects.toMatchObject({ status: 409 });
		expect((await own.getRecord({ collection: CALENDAR_EVENT, rkey }))?.cid).toBe(sold?.cid);

		/** Neon's PDS client, but the other app changes the event again just before the app's next write lands. */
		class Raced extends AgentRepoClient {
			override async putRecord(write: Parameters<RepoClient['putRecord']>[0]) {
				user.client = own;
				await changeEvent({ description: 'Doors at 22:00' });

				return super.putRecord(write);
			}
		}

		// The PDS checks the versions the form showed too, so a change HappyView hasn't heard of isn't written over.
		const show = await own.getRecord({ collection: COLLECTION.show, rkey });
		const reopened = await open();
		user.client = new Raced(user.did, user.agent);
		await expect(net.app.shows.save(neon, djUri, edit, reopened)).rejects.toMatchObject({ status: 409 });
		expect((await own.getRecord({ collection: COLLECTION.show, rkey }))?.cid).toBe(show?.cid);
		const raced = await own.getRecord({ collection: CALENDAR_EVENT, rkey });
		expect(raced?.value).toMatchObject({ name: 'Night Owls (sold out)', description: 'Doors at 22:00' });

		// Once HappyView has that version, the edit goes on it and keeps what the other app added.
		const served = async () =>
			(await net.app.happyView.query('getRecords', { uris: [raced!.uri] })).records.map((record) => record.cid);

		await expect.poll(served, { timeout: 10_000 }).toEqual([raced?.cid]);
		await net.app.shows.save(neon, djUri, edit, await open());
		expect((await own.getRecord({ collection: CALENDAR_EVENT, rkey }))?.value).toMatchObject({
			name: 'Night Owls (sold out)',
			description: 'Doors at 22:00'
		});
		expect(await net.app.shows.edited(neon.did, await net.app.shows.forPerformer(djUri))).toEqual([]);

		await net.app.shows.remove(neon, djUri, rkey);
		await net.app.follows.unfollow(pat, followed);
		expect(await net.app.shows.forPerformer(djUri)).toEqual([]);
		expect(await own.getRecord({ collection: CALENDAR_EVENT, rkey })).toBeNull();
		expect(await net.app.follows.state(followed, pat.did)).toEqual({ followers: 0, following: false });
	});

	it("shows a DJ's stats and sets, and their press kits, read through HappyView", async () => {
		const neon = net.user('neon');
		const viewer = await net.viewer('neon');
		const team = await net.app.teams.ensureDjSpace(viewer, neon.did);

		/** What locallibrary publishes: the stats record, or a set stamped with when it went out. */
		type Published = typeof DEMO_DJ_PROFILE | ((typeof DEMO_DJ_SETS)[number] & { createdAt: string });

		const write = (collection: string, rkey: string, record: Published) =>
			neon.agent.com.atproto.repo.putRecord({
				repo: neon.did,
				collection,
				rkey,
				record: { $type: collection, ...record }
			});

		// What locallibrary publishes, which reaches HappyView over Jetstream.
		const stats = (await write(COLLECTION.djProfile, 'self', DEMO_DJ_PROFILE)).data;

		const set = (
			await write(COLLECTION.djSet, '3djsetflow2', { ...DEMO_DJ_SETS[0], createdAt: new Date().toISOString() })
		).data;

		const indexed = async () =>
			(await net.app.happyView.query('getRecords', { uris: [stats.uri, set.uri] })).records.map((record) => record.cid);

		await expect.poll(indexed, { timeout: 10_000 }).toEqual([stats.cid, set.cid]);

		const [activity] = await net.app.dj.activity([{ did: neon.did, handle: neon.handle }]);
		expect(activity.profile?.tempo).toEqual(DEMO_DJ_PROFILE.tempo);
		expect(activity.sets.map((played) => [played.uri, played.title, played.tracks.length])).toEqual([
			[set.uri, DEMO_DJ_SETS[0].title, DEMO_DJ_SETS[0].tracks.length]
		]);
		expect(activity.sets[0].tracks[0]).toMatchObject({ bpmCentis: 12400, key: '8A', startSeconds: 0 });

		const fields: EpkFields = { title: 'Clubs', access: ACCESS_PRESETS[0].access, content: { bio: 'The long bio' } };

		/** Neon saves the form as a draft over version `cid` of the press kit `rkey` (a new one without it), and publishes. */
		const publish = async (values: EpkFields, rkey?: string, cid?: string) => {
			const draft = await net.app.epks.drafts.save(viewer, team, { rkey, cid, values });
			const result = await net.app.epks.drafts.publish(viewer, team, draft!.rkey);

			if (result.kind === 'conflict') throw new Error('the draft conflicts');

			return result.epk;
		};

		// Each publish waits until HappyView serves it, and a draft saves only over the version its form was opened on.
		const epk = await publish(fields);
		expect((await net.app.epks.forTeam(team)).map((kit) => kit.uri)).toEqual([epk.uri]);
		const edited = await publish({ ...fields, title: 'Clubs, edited' }, epk.rkey, epk.cid);
		expect((await net.app.epks.get(team, epk.rkey))?.epk.record.title).toBe('Clubs, edited');

		// Another app edits it in the root's repo while the form is open on `edited`. Once HappyView has that change, the
		// form's save is refused; reloaded, it saves.
		const root = await net.app.core.root();
		const current = await root.getRecord({ collection: COLLECTION.epk, rkey: epk.rkey });
		await root.putRecord({
			collection: COLLECTION.epk,
			rkey: epk.rkey,
			record: { ...current!.value, headline: 'Elsewhere' }
		});
		await expect
			.poll(async () => (await net.app.epks.get(team, epk.rkey))?.epk.record.headline, { timeout: 10_000 })
			.toBe('Elsewhere');
		await expect(
			net.app.epks.drafts.save(viewer, team, {
				rkey: epk.rkey,
				cid: edited.cid,
				values: { ...fields, title: 'Stale' }
			})
		).rejects.toMatchObject({ status: 409 });
		const reloaded = (await net.app.epks.get(team, epk.rkey))!.epk;
		expect(reloaded.record).toMatchObject({ title: 'Clubs, edited', headline: 'Elsewhere' });
		await publish({ ...fields, title: 'Clubs, again', headline: 'Elsewhere' }, epk.rkey, reloaded.cid);
		expect((await net.app.epks.get(team, epk.rkey))?.epk.record).toMatchObject({ title: 'Clubs, again' });

		await net.app.epks.remove(viewer, (await net.app.epks.get(team, epk.rkey))!);
		expect(await net.app.epks.get(team, epk.rkey)).toBeNull();
		expect(await net.app.epks.forTeam(team)).toEqual([]);
	});

	it("has HappyView re-read a locallibrary account's records when it asks with service auth from its PDS", async () => {
		const kai = net.user('kai');
		const audience = net.app.config.serviceDid;
		const { data } = await kai.agent.com.atproto.server.getServiceAuth({ aud: audience, lxm: REQUEST_INDEX });

		const call = async (token: string) => {
			const request = new Request(`${net.app.config.publicUrl}/xrpc/${REQUEST_INDEX}`, {
				method: 'POST',
				headers: { authorization: `Bearer ${token}` }
			});

			const response = await requestIndex({ request, locals: { app: net.app, log: silentLogger, flags: flagsOff } });

			return { status: response.status, body: await response.json() };
		};

		expect(await call(data.token)).toEqual({ status: 200, body: { indexed: true } });

		// A token for another method, as a PDS signs one for any lxm it's asked for, is turned away.
		const other = await kai.agent.com.atproto.server.getServiceAuth({
			aud: audience,
			lxm: 'com.atproto.space.notifySpaceUpdate'
		});

		expect((await call(other.data.token)).status).toBe(401);
	});

	it("reads the Bluesky follows of a DJ's press kit team through HappyView, for their press kits", async () => {
		const neon = net.user('neon');
		const viewer = await net.viewer('neon');
		const team = await net.app.teams.ensureDjSpace(viewer, neon.did);

		const follow = async (subject: string) =>
			(
				await neon.agent.com.atproto.repo.createRecord({
					repo: neon.did,
					collection: BSKY_FOLLOW,
					record: { $type: BSKY_FOLLOW, subject, createdAt: new Date().toISOString() }
				})
			).data;

		const followed = async () =>
			(await net.app.happyView.query('listRecords', { actor: neon.did, collection: BSKY_FOLLOW })).records.map(
				(record) => record.value.subject
			);

		// Before any of their press kits reads follows, HappyView turns Neon's away.
		const before = await follow(net.user('pat').did);
		await expect
			.poll(async () => (await net.app.happyView.query('getRecords', { uris: [before.uri] })).records)
			.toEqual([]);

		// People Neon follows get in at once; promoters and anyone else ask.
		const { access } = ACCESS_PRESETS.find(
			(preset) => preset.access.following !== preset.access.anyone && preset.access.promoters === preset.access.anyone
		)!;

		const values: EpkFields = { title: 'Followers', access, content: { bio: 'Bio' } };
		const draft = await net.app.epks.drafts.save(viewer, team, { values });
		const published = await net.app.epks.drafts.publish(viewer, team, draft!.rkey);

		if (published.kind === 'conflict') throw new Error('the draft conflicts');
		const kit = { epk: published.epk, owner: team };

		// Its first one does, so HappyView re-reads the team's follows from before, and keeps the ones after.
		await expect.poll(followed, { timeout: 10_000 }).toEqual([net.user('pat').did]);
		expect(await net.app.epks.ruleForViewer(kit, net.user('pat').did)).toBe(access.following);
		expect(await net.app.epks.ruleForViewer(kit, net.user('kai').did)).toBe(access.anyone);
		await follow(net.user('kai').did);
		await expect.poll(followed, { timeout: 10_000 }).toContain(net.user('kai').did);

		await net.app.epks.remove(viewer, kit);
	});

	it("lets an admin verify a performer on Bluesky from the root's repo, and remove it, read through HappyView", async () => {
		const ada = await net.viewer('ada');
		const neon = net.user('neon');
		const milo = net.user('milo');
		const root = await net.app.core.root();
		await expect(net.app.verifications.grant(ada, milo.did)).rejects.toThrow('Only performers can be verified');
		await expect(net.app.verifications.grant(ada, neon.did)).rejects.toThrow(`@${neon.handle} has no display name`);

		const name = async (displayName: string) =>
			(
				await neon.agent.com.atproto.repo.putRecord({
					repo: neon.did,
					collection: BSKY_PROFILE,
					rkey: 'self',
					record: { $type: BSKY_PROFILE, displayName, description: 'Rolling techno' }
				})
			).data;

		// A performer's Bluesky profile reaches HappyView over Jetstream, kept as written.
		const named = await name('Neon');
		await expect
			.poll(async () => (await net.app.happyView.query('getRecords', { uris: [named.uri] })).records, {
				timeout: 10_000
			})
			.toEqual([
				{
					uri: named.uri,
					cid: named.cid,
					value: { $type: BSKY_PROFILE, displayName: 'Neon', description: 'Rolling techno' }
				}
			]);

		await net.app.verifications.grant(ada, neon.did);
		const [record] = await root.listRecords(VERIFICATION);
		expect(record.uri).toMatch(new RegExp(`^at://${net.rootDid}/${VERIFICATION}/`));
		expect(record.value).toMatchObject({ subject: neon.did, handle: neon.handle, displayName: 'Neon' });
		expect((await net.app.verifications.list()).map((item) => item.cid)).toEqual([record.cid]);
		expect(await net.app.verifications.statuses([neon.did, milo.did])).toEqual({
			[neon.did]: 'verified',
			[milo.did]: 'unverified'
		});

		// A rename shows as out of date, and re-verifying swaps on the version HappyView serves.
		await name('Neon Tide');
		await expect
			.poll(() => net.app.verifications.statuses([neon.did]), { timeout: 10_000 })
			.toEqual({ [neon.did]: 'outdated' });
		await net.app.verifications.grant(ada, neon.did);
		expect(await net.app.verifications.statuses([neon.did])).toEqual({ [neon.did]: 'verified' });
		expect((await root.listRecords(VERIFICATION)).map((item) => item.value.displayName)).toEqual(['Neon Tide']);

		await net.app.verifications.revoke(ada, neon.did);
		expect(await root.listRecords(VERIFICATION)).toEqual([]);
		expect(await net.app.verifications.list()).toEqual([]);
	});

	it('asks an account whose grant predates follows to sign in again, then follows with or without spaces', async () => {
		const followed = (await net.app.profiles.get(net.user('neon').did))!;

		// The grant sessions without spaces support got before the app wrote follows, from a sign-in back then.
		await net.signInWithOAuth('fan', 'atproto');
		await net.app.db
			.updateTable('account')
			.set({ publicWrites: null })
			.where('did', '=', net.user('fan').did)
			.execute();
		await expect(net.app.follows.follow(await net.viewer('fan'), followed)).rejects.toThrow(ReauthError);

		// A sign-in since then that still didn't get it can't be fixed by signing in again.
		await net.signInWithOAuth('fan', 'atproto');
		await expect(net.app.follows.follow(await net.viewer('fan'), followed)).rejects.toThrow(
			"Your account's server doesn't allow this yet"
		);

		// What a PDS without spaces grants when the app falls back to the base scopes.
		await net.signInWithOAuth('fan', undefined, { requested: net.app.oauth.scopes.base });
		const fan = await net.viewer('fan');
		expect(fan.spacesCapable).toBe(false);
		await net.app.follows.follow(fan, followed);
		expect(await net.app.follows.state(followed, fan.did)).toEqual({ followers: 1, following: true });

		// The permission set covers follows for everyone else.
		await net.signInWithOAuth('fan');
		expect((await net.viewer('fan')).spacesCapable).toBe(true);
		await net.app.follows.unfollow(await net.viewer('fan'), followed);
		expect(await net.app.follows.state(followed, fan.did)).toEqual({ followers: 0, following: false });
	});

	it('asks someone to sign in again when the app requests scopes their OAuth grant predates', async () => {
		const kai = net.user('kai');

		const tracklists = [
			{ bytes: new TextEncoder().encode(JSON.stringify(sampleReport)), mimeType: 'application/json' }
		];

		const mixes = [{ title: 'Basement', url: 'https://mixes.test/basement' }];
		// Grants from before tracklists can't upload JSON. Approving everything but blob uploads gets a
		// grant like that from the PDS, recorded the way sign-ins were then: spaces-capable.
		const granted = await net.signInWithOAuth('kai', withoutBlobs());
		await net.app.accounts.recordLogin({
			did: kai.did,
			handle: kai.handle,
			pdsUrl: net.pds.url,
			grantedScope: granted,
			spacesCapable: true,
			publicWrites: true
		});
		const stale = { did: kai.did, handle: kai.handle, roles: [], isAdmin: false, isStaff: false, spacesCapable: true };
		// The PDS refuses the upload for the missing "blob:application/json" scope, which signing in again grants.
		await expect(
			net.app.profiles.save(stale, profile('Kai Tapes', section({ mixes }), { tracklists }))
		).rejects.toBeInstanceOf(ReauthError);

		expect(await net.app.viewer(kai.did)).toBeNull();

		await net.signInWithOAuth('kai');
		const viewer = await net.viewer('kai');
		expect(viewer.spacesCapable).toBe(true);

		await net.app.profiles.save(viewer, profile('Kai Tapes', section({ mixes }), { tracklists }));
		const saved = await net.app.profiles.get(kai.did);
		expect(saved?.uri).toBe(`at://${kai.did}/${COLLECTION.profile}/self`);
		expect(saved?.record.performer?.mixes?.[0]?.tracklist?.mimeType).toBe('application/json');
	});

	it('treats an OAuth grant missing scopes the user declined as one without spaces support', async () => {
		// If it counted as spaces-capable, it would always look stale and every sign-in would land back
		// on the login page.
		await net.signInWithOAuth('kai', withoutBlobs());
		expect((await net.viewer('kai')).spacesCapable).toBe(false);
	});

	it('lets a requester withdraw a pending request', async () => {
		const lee = await net.viewer('lee');
		await net.app.profiles.save(lee, profile('Lee Lights'));
		const own = (await net.app.profiles.get(lee.did))!;

		const request = await net.app.requests.submit({
			actor: lee,
			kind: 'list',
			listing: { subject: own.uri, cid: own.cid }
		});

		await net.app.requests.withdraw(lee, request.uri);
		expect((await net.app.requests.get(request.uri))?.status).toBe('withdrawn');
		await net.settle();
		expect((await net.app.requests.get(request.uri))?.status).toBe('withdrawn');
	});

	let bookingSpace = '';

	it("opens a private booking space shared only by the promoter and the DJ's people", async () => {
		// Only a promoter sends inquiries, and Lee is a DJ already.
		await net.turnOn('lee', 'promoter');
		const lee = await net.viewer('lee');
		// Pat answers Neon's bookings as their manager.
		const { space } = (await net.app.performerRegistry.forDj(net.user('neon').did))!;
		await net.app.sharedSpaces.addPerson(await net.viewer('ada'), space, { did: net.user('pat').did, role: 'manager' });
		bookingSpace = await net.app.bookings.start({
			actor: lee,
			performerUri: djUri,
			show: { title: 'Rooftop Rave', date: '2026-12-01T22:00:00.000Z', capacity: 300, budgetTier: 'emerging' },
			message: 'Are you free on the 1st?'
		});
		expect(parseSpaceUri(bookingSpace)?.type).toBe(SPACE_TYPE.booking);
		const root = await net.app.core.root();
		const members = (await root.listMembers(bookingSpace)).map((member) => member.did).sort();
		expect(members).toEqual([net.user('neon').did, net.user('pat').did, lee.did].sort());

		await net.app.bookings.message({
			actor: await net.viewer('neon'),
			space: bookingSpace,
			text: 'Yes! Send details.'
		});
		await net.app.bookings.setStatus({ actor: await net.viewer('pat'), space: bookingSpace, status: 'negotiating' });
		await expect(
			net.app.bookings.message({ actor: await net.viewer('ada'), space: bookingSpace, text: 'hi' })
		).rejects.toBeInstanceOf(ForbiddenError);

		await net.settle();
		const { thread, events } = await net.app.bookings.thread(lee, bookingSpace);
		expect(thread.status).toBe('negotiating');
		expect(events.map((event) => event.kind)).toEqual(['inquiry', 'message', 'status']);
		expect(events[1]).toMatchObject({ text: 'Yes! Send details.', author: { did: net.user('neon').did } });
		const status = await net.app.syncer.status();
		expect(status.find((watched) => watched.space === bookingSpace)?.repos.length).toBeGreaterThanOrEqual(3);
	});

	it("keeps a promoter's planner in a personal space on their own PDS", async () => {
		const lee = await net.viewer('lee');
		await net.app.planner.save(lee, djUri, 'Great for rooftops');

		const rkey = await net.app.planner.saveShow(lee, {
			details: { title: 'Rooftop Rave', capacity: 300 },
			lineup: [{ performer: djUri, slot: '22:00', status: 'contacted' }]
		});

		expect(await net.app.planner.saves(lee)).toEqual([
			expect.objectContaining({ performer: djUri, note: 'Great for rooftops' })
		]);
		expect((await net.app.planner.show(lee, rkey))?.lineup[0]).toMatchObject({ status: 'contacted' });
		const space = await net.user('lee').client.getSpace(plannerSpace(lee.did));
		expect(space?.policy).toEqual(memberSpacePolicy());
		await net.app.planner.unsave(lee, djUri);
		expect(await net.app.planner.saves(lee)).toEqual([]);
	});

	it('lets someone signed in with OAuth make every space write the app makes with their session', async () => {
		const granted = await net.signInWithOAuth('remy');
		// The PDS answers with the set expanded into the scopes it lists, not the `include:` the app asked for.
		expect(granted).not.toContain('include:');
		expect(granted).toContain(`space:${SPACE_TYPE.planner}?authority=${net.user('remy').did}&skey=self`);
		const remy = await net.viewer('remy');
		expect(remy.spacesCapable).toBe(true);
		// The DJ section went on with their mix; inquiries and the planner need the promoter one too.
		await net.turnOn('remy', 'promoter');

		const own = (await net.app.profiles.get(remy.did))!;

		const request = await net.app.requests.submit({
			actor: remy,
			kind: 'list',
			listing: { subject: own.uri, cid: own.cid }
		});

		await net.app.requests.withdraw(remy, request.uri);

		const space = await net.app.bookings.start({
			actor: remy,
			performerUri: djUri,
			show: { title: 'Dock Party', date: '2026-12-08T22:00:00.000Z', capacity: 200, budgetTier: 'emerging' },
			message: 'Free on the 8th?'
		});

		await net.app.bookings.message({ actor: remy, space, text: 'Doors at ten.' });
		await net.app.bookings.setStatus({ actor: remy, space, status: 'cancelled' });

		await net.app.planner.save(remy, djUri);
		const details = { title: 'Dock Party', capacity: 200 };
		const rkey = await net.app.planner.saveShow(remy, { details, lineup: [] });
		await net.app.planner.saveShow(remy, { rkey, details, lineup: [{ performer: djUri, status: 'contacted' }] });
		await net.app.planner.unsave(remy, djUri);
		await net.app.planner.deleteShow(remy, rkey);

		await net.settle();
		const entries = await net.app.audit.list({ actor: remy.did });
		expect(entries.length).toBeGreaterThanOrEqual(10);
		expect(entries.filter((entry) => entry.actorStatus !== 'verified')).toEqual([]);
	});

	it('posts a bug report to userinput.app from the account that approved it, and only once they have', async () => {
		const sol = net.user('sol');
		const report = { title: 'The map is blank', body: 'On /match it never loads.' };
		await net.signInWithOAuth('sol');
		expect(await net.app.bugReports.canPost(sol.did)).toBe(false);
		await expect(net.app.bugReports.post(sol.did, report)).rejects.toThrow('Missing required scope');
		// Approving it later keeps everything else they'd approved.
		await net.signInWithOAuth('sol', undefined, { optional: 'bugReport' });
		expect(await net.app.bugReports.canPost(sol.did)).toBe(true);
		expect((await net.viewer('sol')).spacesCapable).toBe(true);

		const url = await net.app.bugReports.post(sol.did, report);

		const [, rkey] = url.split(`https://userinput.app/d/${sol.did}/`);

		const read = (repo: string, collection: string, key: string) =>
			sol.agent.com.atproto.repo.getRecord({ repo, collection, rkey: key });

		const { data } = await read(sol.did, USERINPUT.discussion, rkey);
		// The report pinned the version HappyView serves, which it read from the root's PDS (the space predates it).
		const { data: space } = await read(net.rootDid, USERINPUT.space, net.app.config.userinputSpace!.split('/').at(-1)!);

		expect(data.value).toMatchObject({ ...report, tags: ['bug', 'web'], space: { uri: space.uri, cid: space.cid } });
	});

	it('reads the email address only once someone opts in, and keeps every approval across sign-ins', async () => {
		const sol = net.user('sol');

		const holdsEmail = async () =>
			grantsAll((await net.app.accounts.get(sol.did))?.grantedScope, SCOPES.email, sol.did, net.rootDid);

		const email = async () => {
			const session = await net.app.oauth.restore(sol.did);

			return (await new Agent(session!).com.atproto.server.getSession()).data.email;
		};

		await net.signInWithOAuth('sol');
		expect(await holdsEmail()).toBe(false);
		expect(await email()).toBeUndefined();

		await net.signInWithOAuth('sol', undefined, { optional: 'email' });
		expect(await holdsEmail()).toBe(true);
		expect(await email()).toBe('sol@example.test');

		// As the sign-in callback does for someone turning email on. The dev PDS never confirms an address.
		const optIn = await net.app.notificationChannels.onSignIn({
			did: sol.did,
			scope: (await net.app.accounts.get(sol.did))?.grantedScope ?? '',
			optIn: true,
			session: async () =>
				(await new Agent((await net.app.oauth.restore(sol.did))!).com.atproto.server.getSession()).data
		});

		expect(optIn).toBe('read');
		expect(await net.app.notificationChannels.get(sol.did, 'email')).toMatchObject({
			address: 'sol@example.test',
			status: 'paused',
			pausedReason: 'email_unconfirmed'
		});
		expect(await net.app.bugReports.canPost(sol.did)).toBe(true);
		expect((await net.viewer('sol')).spacesCapable).toBe(true);

		// A later sign-in, on another device say, asks for both again.
		await net.signInWithOAuth('sol');
		expect(await holdsEmail()).toBe(true);
		expect(await net.app.bugReports.canPost(sol.did)).toBe(true);
	});

	it('brings someone who turns down sharing their email back to the settings, and anyone else to sign-in', async () => {
		const callback = async (url: URL) => {
			try {
				await oauthCallback({ url, locals: { app: net.app, log: silentLogger, flags: flagsOff } });
			} catch (thrown) {
				return isRedirect(thrown) ? thrown.location : thrown;
			}
		};

		const state = JSON.stringify({ next: '/dashboard/account/notifications', intent: 'email' });
		const declined = await net.declineOAuth('sol', { optional: 'email', state });
		expect(declined.searchParams.get('error')).toBe('access_denied');
		expect(await callback(declined)).toBe('/dashboard/account/notifications?email=declined');

		expect(await callback(await net.declineOAuth('sol'))).toBe('/login?error=denied');
	});

	it('files on behalf of accounts whose PDS lacks spaces support, and says so in the audit log', async () => {
		const legacy = { ...(await net.viewer('lee')), spacesCapable: false };
		await net.app.accounts.recordLogin({
			did: legacy.did,
			handle: 'lee.test',
			pdsUrl: null,
			grantedScope: 'atproto',
			spacesCapable: false,
			publicWrites: false
		});
		const own = (await net.app.profiles.get(legacy.did))!;

		const request = await net.app.requests.submit({
			actor: legacy,
			kind: 'list',
			listing: { subject: own.uri, cid: own.cid }
		});

		expect(request.repoDid).toBe(net.rootDid);
		expect(request.requester.did).toBe(legacy.did);
		expect(request.record.onBehalfOf).toBe(legacy.did);
		await net.app.audit.idle();
		const [entry] = await net.app.audit.list({ actor: legacy.did, action: 'request.submit' });
		expect(entry.actorStatus).toBe('unsupported');
		expect(entry.rootStatus).not.toBe('pending');
		await net.app.accounts.recordLogin({
			did: legacy.did,
			handle: 'lee.test',
			pdsUrl: null,
			grantedScope: net.app.oauth.scopes.full,
			spacesCapable: true,
			publicWrites: true
		});
	});

	it('flags an audit copy that its author edits after the fact', async () => {
		await net.settle();
		const [entry] = await net.app.audit.list({ actor: net.user('pat').did, action: 'request.update' });

		const original = await net.user('pat').client.getSpaceRecord({
			space: net.app.spaces.audit,
			repo: net.user('pat').did,
			collection: COLLECTION.auditEntry,
			rkey: entry.id
		});

		await net.user('pat').client.putSpaceRecord({
			space: net.app.spaces.audit,
			collection: COLLECTION.auditEntry,
			rkey: entry.id,
			record: { ...original!.value, summary: 'Nothing to see here' }
		});
		await net.settle();
		const after = await net.app.audit.get(entry.id);
		expect(after?.actorStatus).toBe('failed');
		expect(after?.actorError).toMatch(/does not match/);
		expect(await net.app.audit.verifyChain()).toMatchObject({ ok: true });
	});

	// Listings and booking details never lived in this index: HappyView and the root's spaces keep serving them.
	it('rebuilds the local index from atproto after losing it', async () => {
		const { db } = net.app;

		const before = {
			requests: await net.app.requests.counts(),
			audit: (await net.app.audit.stats()).total,
			roles: await net.app.staff.roles(net.user('milo').did)
		};

		const ada = await net.viewer('ada');
		const group = await net.app.flags.createGroup(ada, { name: 'Beta', members: [net.user('lee').did] });
		await net.app.flags.updateFlag(ada, 'parityCanary', {
			enabled: true,
			everyone: false,
			percentage: 0,
			groups: [group],
			dids: []
		});
		await net.settle();
		const flagged = await net.app.flags.list();

		for (const table of [
			'auditEntry',
			'auditCopy',
			'request',
			'staffRole',
			'featureFlag',
			'flagGroup',
			'spaceRecord',
			'syncedRepo',
			'bookingEvent',
			'bookingParticipant',
			'bookingThread'
		] as const) {
			await db.deleteFrom(table).execute();
		}

		await db.updateTable('spaceWatch').set({ spaceRev: null }).execute();
		await net.app.syncer.syncAll();
		// Decisions reference requests, so a second pass applies any that synced first.
		await db.deleteFrom('syncedRepo').execute();
		await db.deleteFrom('spaceRecord').execute();
		await net.app.syncer.syncAll();

		expect(await net.app.requests.counts()).toEqual(before.requests);
		expect(await net.app.staff.roles(net.user('milo').did)).toEqual(before.roles);
		expect(await net.app.flags.list()).toEqual(flagged);
		expect(await net.app.flags.evaluate(net.user('lee').did)).toEqual({ ...flagsOff, parityCanary: true });
		expect(await net.app.flags.evaluate(net.user('pat').did)).toEqual(flagsOff);
		expect((await net.app.audit.stats()).total).toBeGreaterThanOrEqual(before.audit);
		expect(await net.app.audit.verifyChain()).toMatchObject({ ok: true });
		const neon = await net.viewer('neon');
		expect(await net.app.performerRegistry.byUri(djUri)).toMatchObject({ kind: 'dj', did: neon.did });
		const team = await net.app.teams.ensureDjSpace(neon, neon.did);
		expect(await net.app.bookingDetails.read(neon, team)).toMatchObject({
			details: { bookingEmail: 'bookings@neontide.test' }
		});
		const { events } = await net.app.bookings.thread(await net.viewer('lee'), bookingSpace);
		expect(events).toHaveLength(3);
	});

	it('drops a deleted space however often it hears, and syncs it from scratch once it is back', async () => {
		const root = await net.app.core.root();
		const lee = await net.viewer('lee');

		const space = await net.app.bookings.start({
			actor: lee,
			performerUri: djUri,
			show: { title: 'Basement', date: '2027-03-01T22:00:00.000Z', capacity: 120, budgetTier: 'emerging' },
			message: 'Free in March?'
		});

		await net.settle();
		const status = await net.app.syncer.status();
		const errors = status.flatMap((watched) => [watched.lastError, ...watched.repos.map((repo) => repo.lastError)]);
		// Every repo was checked against MACs from the PDS.
		expect(errors.filter(Boolean)).toEqual([]);

		const writers = async () =>
			(await net.app.db.selectFrom('spaceRecord').select('repoDid').where('spaceUri', '=', space).execute())
				.map((row) => row.repoDid)
				.sort();

		expect(await writers()).toEqual([net.rootDid, lee.did].sort());

		// The root's credential reads the space's records and one record, checked against the MACs the PDS sends.
		const { records } = await net.user('lee').client.listSpaceRecords({ space, repo: lee.did });
		const [inquiry] = records;
		const reader = net.app.core.spaceReader!;

		await expect(
			reader.get({ space, repo: lee.did, collection: inquiry.collection, rkey: inquiry.rkey })
		).resolves.toMatchObject({ cid: inquiry.cid });
		await expect(reader.list({ space, collection: inquiry.collection })).resolves.toContainEqual(
			expect.objectContaining({ repo: lee.did, cid: inquiry.cid })
		);

		// The host's notice alone isn't proof: the authority confirms it by refusing a fresh credential.
		await root.deleteSpace(space);
		await net.app.syncer.reauthorize(space);
		await net.app.syncer.reauthorize(space);
		expect(await writers()).toEqual([]);
		await expect(net.app.bookings.thread(lee, space)).rejects.toThrow(NotFoundError);

		// Watched again before it's recreated, the authority answers SpaceDeleted, so it's dropped once more.
		await net.app.syncer.watch(space);
		await net.app.syncer.sync(space);
		expect((await net.app.syncer.status()).map((watched) => watched.space)).not.toContain(space);

		await root.createSpace({
			spaceType: SPACE_TYPE.booking,
			skey: space.split('/').at(-1)!,
			policy: memberSpacePolicy()
		});
		await root.putMember({ space, did: lee.did, read: true, write: true });
		// The authority learns of a writer from its writes, so the promoter's old repo reappears with a new one.
		await net.user('lee').client.createSpaceRecord({
			space,
			collection: COLLECTION.bookingMessage,
			record: { text: 'Still on?', createdAt: new Date().toISOString() }
		});
		await net.pds.processAll();
		await net.app.syncer.watch(space);
		await net.app.syncer.sync(space);
		// The root's repo went with the space; the promoter's, inquiry and all, comes back under the new one.
		expect(await writers()).toEqual([lee.did, lee.did]);
		const { events } = await net.app.bookings.thread(lee, space);
		expect(events.map((event) => event.kind)).toEqual(['inquiry', 'message']);
	});

	it("moves a DJ's booking threads with the people who answer them, leaving the promoter in them", async () => {
		const ada = await net.viewer('ada');
		const lee = await net.viewer('lee');
		const [pat, neon, sol] = [net.user('pat'), net.user('neon'), net.user('sol')];
		const root = await net.app.core.root();

		// Sol, a DJ staff list, with Pat answering their bookings.
		const { uri: dj } = await net.listedDj('sol', 'Night Shift', 'ada', ['pat']);
		const { space } = (await net.app.performerRegistry.forDj(sol.did))!;

		const show = { title: 'Warehouse' };
		const open = await net.app.bookings.start({ actor: lee, performerUri: dj, show, message: 'Free?' });
		const settled = await net.app.bookings.start({ actor: lee, performerUri: dj, show, message: 'And now?' });
		await net.app.bookings.setStatus({ actor: await net.viewer('pat'), space: settled, status: 'declined' });

		const members = async (thread: string) => (await root.listMembers(thread)).map((member) => member.did).sort();
		const threads = async (did: string) => (await net.app.bookings.threadsFor(did)).map((thread) => thread.space);

		// Each change to the DJ's people brings their threads in line (PerformerTeams.syncSpaces).
		await net.app.sharedSpaces.addPerson(ada, space, { did: neon.did, role: 'manager' });
		expect(await members(open)).toEqual([lee.did, neon.did, pat.did, sol.did].sort());
		expect(await members(settled)).toEqual([lee.did, pat.did, sol.did].sort());
		await net.app.bookings.message({ actor: await net.viewer('neon'), space: open, text: 'Joining in.' });

		await net.app.sharedSpaces.removePerson(ada, space, pat.did);
		// The hourly pass changes nothing more.
		await net.app.sharedSpaces.reconcile();
		expect(await members(open)).toEqual([lee.did, neon.did, sol.did].sort());
		expect(await members(settled)).toEqual([lee.did, sol.did].sort());
		expect(await threads(pat.did)).not.toContain(open);
		await expect(
			net.app.bookings.message({ actor: await net.viewer('pat'), space: open, text: 'Still here?' })
		).rejects.toBeInstanceOf(ForbiddenError);

		await net.settle();
		expect(await threads(neon.did)).toContain(open);
		const { events } = await net.app.bookings.thread(lee, open);
		expect(events.map((event) => event.text)).toEqual(['Free?', 'Joining in.']);
	});
});
