import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { RequestRecord, Viewer } from '#lib/types.ts';
import { ForbiddenError, NotFoundError } from '../core';
import { createTestServices, ROOT } from '../testing/core';
import { RequestService, type UnclaimedClaims } from './requests';
import type { VenueView } from './venues';

const ADMIN = 'did:plc:admin';

const MOD = 'did:plc:mod';

const DJ = 'did:plc:dj';

const PROMOTER = 'did:plc:promoter';

/** An account whose PDS can't write to spaces, so the root files its requests. */
const LEGACY = 'did:plc:legacy';

// Decisions carry the request's CID, which the lexicon checks is one.
const CID = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';

const evidence = { relationship: 'owner', evidence: 'The venue site lists me as its owner.' };

describe('RequestService', () => {
	let t: Awaited<ReturnType<typeof createTestServices>>;
	let venue: VenueView;
	let mod: Viewer;

	beforeEach(async () => {
		t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, MOD, DJ, PROMOTER] });
		await t.staff.grant(await t.viewer(ADMIN), MOD, 'moderator');
		mod = await t.viewer(MOD);
		venue = await t.venues.add(await t.viewer(ADMIN), {
			name: 'Tresor',
			address: { country: 'DE', locality: 'Berlin' }
		});
	});
	afterEach(async () => {
		await t.audit.idle();
		await t.db.destroy();
	});

	const nowish = () => new Date().toISOString();

	/** The URI a request PROMOTER wrote to the moderation space would have. */
	const requestUri = (rkey: string) => `${t.spaces.moderation}/${PROMOTER}/${COLLECTION.request}/${rkey}`;

	/** Indexes a request record as sync would bring it from PROMOTER's repo, skipping the checks `submit` makes. */
	const synced = async (rkey: string, value: Omit<RequestRecord, 'createdAt'> & { createdAt?: string }) => {
		const uri = requestUri(rkey);
		await t.requests.index({ uri, cid: CID, repoDid: PROMOTER, value: { createdAt: nowish(), ...value } });

		return uri;
	};

	/** A claim on the venue from `by`. */
	const claim = async (by = DJ) =>
		t.requests.submit({ actor: await t.viewer(by), kind: 'claim', space: venue.space, claim: evidence });

	/** `did`'s profile with the DJ section on, and their request to be listed in Find DJs. */
	const askListed = async (did = DJ) => {
		await t.profiles.save(await t.viewer(did), {
			basics: { name: 'Neon' },
			performer: { genres: ['techno'] },
			avatar: 'keep',
			swap: null
		});
		const profile = await t.profiles.get(did);

		return t.requests.submit({
			actor: await t.viewer(did),
			kind: 'list',
			listing: { subject: profile!.uri, cid: profile!.cid },
			message: 'Please'
		});
	};

	const auditSummaries = async (action: string) => {
		await t.audit.idle();

		return (await t.audit.list({ action })).map((entry) => entry.summary);
	};

	describe('submit', () => {
		it('lists a DJ on approval, one open request at a time', async () => {
			const request = await askListed();

			expect(request).toMatchObject({ kind: 'list', status: 'pending', record: { message: 'Please' } });
			await expect(
				t.requests.submit({
					actor: await t.viewer(DJ),
					kind: 'list',
					listing: { subject: request.record.listing!.subject, cid: CID }
				})
			).rejects.toThrow('You already asked to be listed. Staff will get to it soon');

			await t.requests.decide({ actor: mod, uri: request.uri, outcome: 'approved' });

			expect(await t.djListings.get(DJ)).not.toBeNull();
			expect(await auditSummaries('request.approve')).toEqual(["Approved did:plc:dj's listing request for Neon"]);
		});

		it('refuses a list request for a profile that is not theirs', async () => {
			await expect(
				t.requests.submit({
					actor: await t.viewer(DJ),
					kind: 'list',
					listing: { subject: performerUri(ROOT, { kind: 'dj', did: PROMOTER }), cid: CID }
				})
			).rejects.toThrow('Set up your profile first');
		});

		it('needs evidence for a claim, and something to claim', async () => {
			await expect(t.requests.submit({ actor: await t.viewer(DJ), kind: 'claim', space: venue.space })).rejects.toThrow(
				'Tell the moderators how to verify your claim'
			);
			await expect(t.requests.submit({ actor: await t.viewer(DJ), kind: 'claim', claim: evidence })).rejects.toThrow(
				new NotFoundError('There is nothing to claim')
			);
		});

		it('fails loudly when the request it just wrote cannot be read back', async () => {
			t.requests.get = async () => null;
			await expect(claim()).rejects.toThrow('Request vanished after submitting');
		});
	});

	describe('claims on unclaimed DJs', () => {
		const unclaimed = performerUri(ROOT, { kind: 'unclaimed', rkey: '3kdj' });
		const djClaim = { relationship: 'self', evidence: 'My SoundCloud links here' };

		it('takes none on an unclaimed DJ the site does not know, and approves none once the DJ is gone', async () => {
			await expect(
				t.requests.submit({ actor: await t.viewer(DJ), kind: 'claim', performer: unclaimed, claim: djClaim })
			).rejects.toThrow(new NotFoundError('That DJ does not exist'));

			const uri = await synced('3unc', { kind: 'claim', performer: unclaimed, claim: djClaim });
			await expect(t.requests.decide({ actor: mod, uri, outcome: 'approved' })).rejects.toThrow('That DJ is gone');
		});

		it('files and approves one through the service, naming the DJ', async () => {
			const approved: string[] = [];

			const service: UnclaimedClaims = {
				check: async () => ({ name: 'Glow' }),
				approve: async (_actor, performer, requester) => {
					approved.push(`${performer} ${requester}`);

					return { name: 'Glow' };
				},
				byUri: async () => null
			};

			const requests = new RequestService(t.core, t.profiles, t.djListings, t.venues, t.sharedSpaces, service);

			const request = await requests.submit({
				actor: await t.viewer(DJ),
				kind: 'claim',
				performer: unclaimed,
				claim: djClaim
			});

			expect(request).toMatchObject({ venue: null, record: { performer: unclaimed } });
			expect(await requests.list({ subject: unclaimed })).toHaveLength(1);
			await requests.decide({ actor: mod, uri: request.uri, outcome: 'approved' });
			expect(approved).toEqual([`${unclaimed} ${DJ}`]);
			expect(await auditSummaries('request.approve')).toEqual(["Approved did:plc:dj's claim for Glow"]);
		});

		it('refuses a claim naming anything but an unclaimed DJ', async () => {
			const service: UnclaimedClaims = {
				check: async () => ({ name: 'Glow' }),
				approve: async () => ({ name: 'Glow' }),
				byUri: async () => null
			};

			const requests = new RequestService(t.core, t.profiles, t.djListings, t.venues, t.sharedSpaces, service);

			await expect(
				requests.submit({
					actor: await t.viewer(DJ),
					kind: 'claim',
					performer: performerUri(ROOT, { kind: 'dj', did: PROMOTER }),
					claim: djClaim
				})
			).rejects.toBeInstanceOf(NotFoundError);
		});
	});

	describe('revise', () => {
		it('lets only the requester revise, and only an undecided request', async () => {
			const request = await claim();
			await expect(
				t.requests.revise(await t.viewer(PROMOTER), request.uri, { message: 'hijack' })
			).rejects.toBeInstanceOf(ForbiddenError);
			await t.requests.decide({ actor: mod, uri: request.uri, outcome: 'rejected', reason: 'No' });
			await expect(t.requests.revise(await t.viewer(DJ), request.uri, { message: 'late' })).rejects.toThrow(
				'This request has already been decided'
			);
			await expect(t.requests.revise(await t.viewer(DJ), requestUri('missing'), {})).rejects.toBeInstanceOf(
				NotFoundError
			);
		});

		it('lets only the requester withdraw', async () => {
			const request = await claim();

			await expect(t.requests.withdraw(await t.viewer(PROMOTER), request.uri)).rejects.toThrow(
				new ForbiddenError('Only the requester can withdraw this request')
			);
			expect((await t.requests.get(request.uri))?.status).toBe('pending');
		});

		it('answers a "changes requested" decision with new claim evidence and a message', async () => {
			const dj = await t.viewer(DJ);
			const request = await claim();

			const asked = await t.requests.decide({
				actor: mod,
				uri: request.uri,
				outcome: 'changesRequested',
				reason: ' Link your site '
			});

			expect(asked).toMatchObject({ status: 'changes_requested', decision: { reason: 'Link your site' } });

			const revised = await t.requests.revise(dj, request.uri, {
				claim: { relationship: 'owner', evidence: 'See our site', links: ['https://tresor.test'] },
				message: ' Added a link '
			});

			expect(revised).toMatchObject({
				status: 'pending',
				venue: { name: 'Tresor' },
				record: { claim: { evidence: 'See our site' }, message: 'Added a link' }
			});
			expect(await auditSummaries('request.changesRequested')).toEqual([
				"Requested changes to did:plc:dj's claim for Tresor"
			]);
		});

		it('keeps a listing request to a note', async () => {
			const request = await askListed();

			await expect(t.requests.revise(await t.viewer(DJ), request.uri, { claim: evidence })).rejects.toThrow(
				'Edit your profile instead. Staff see it as it is when they review'
			);
			expect(
				(await t.requests.revise(await t.viewer(DJ), request.uri, { message: ' ' })).record.message
			).toBeUndefined();
		});

		it('asks the requester to sign in again when their repo holds the request but the app has no session', async () => {
			const request = await claim();
			t.capable.delete(DJ);
			await expect(t.requests.revise(await t.viewer(DJ), request.uri, { message: 'hi' })).rejects.toThrow(
				'Sign in again to edit this request'
			);
		});

		it('revises and withdraws a request filed on behalf through the root', async () => {
			const legacy = await t.viewer(LEGACY);
			const request = await claim(LEGACY);

			const revised = await t.requests.revise(legacy, request.uri, { message: 'New' });
			expect(revised).toMatchObject({ repoDid: ROOT, record: { onBehalfOf: LEGACY, message: 'New' } });
			await t.requests.withdraw(legacy, request.uri);
			expect((await t.requests.get(request.uri))?.status).toBe('withdrawn');
			const written = t.net.spaceRecordsIn(t.spaces.moderation, ROOT).find((record) => record.uri === request.uri);
			expect(written?.value).toMatchObject({ onBehalfOf: LEGACY, withdrawnAt: expect.any(String) });
		});
	});

	describe('decide', () => {
		it('denies and records reviews by non-staff and by the requester, whatever the outcome', async () => {
			const dj = await t.viewer(DJ);
			const theirs = await claim(PROMOTER);
			const own = await claim(MOD);

			await expect(t.requests.decide({ actor: dj, uri: theirs.uri, outcome: 'approved' })).rejects.toThrow(
				new ForbiddenError('Only moderators and admins can review requests')
			);
			await expect(
				t.requests.decide({ actor: dj, uri: theirs.uri, outcome: 'changesRequested', reason: 'x' })
			).rejects.toBeInstanceOf(ForbiddenError);
			await expect(t.requests.decide({ actor: mod, uri: own.uri, outcome: 'rejected', reason: 'x' })).rejects.toThrow(
				new ForbiddenError("You can't review your own request")
			);

			await t.audit.idle();
			const denied = await t.audit.list({ outcome: 'denied' });
			expect(denied.map((entry) => [entry.action, entry.actorDid, entry.reason]).toReversed()).toEqual([
				['request.approve', DJ, 'Only moderators and admins can review requests'],
				['request.changesRequested', DJ, 'Only moderators and admins can review requests'],
				['request.reject', MOD, "You can't review your own request"]
			]);
			expect((await t.requests.get(theirs.uri))?.status).toBe('pending');
		});

		it("names the language of a request's message and a claim's evidence, and the decision's reason in the moderator's", async () => {
			const submitted = await askListed();
			const claimed = await claim(PROMOTER);

			expect(submitted.record.langs).toEqual(['en']);
			expect(claimed.record.langs).toEqual(['en']);

			await t.requests.decide({ actor: await t.viewer(MOD), uri: claimed.uri, outcome: 'rejected', reason: 'Not yet' });

			const decisions = t.net.spaceRecordsIn(t.spaces.moderation, ROOT).map(({ value }) => value);
			expect(decisions).toEqual([expect.objectContaining({ reason: 'Not yet', langs: ['en'] })]);
		});

		it("won't approve a listing request once the requester's profile is gone", async () => {
			const uri = await synced('3list', {
				kind: 'list',
				listing: { subject: `at://${PROMOTER}/${COLLECTION.profile}/self` }
			});

			await expect(t.requests.decide({ actor: mod, uri, outcome: 'approved' })).rejects.toThrow(
				'Their profile is gone'
			);
			await t.requests.decide({ actor: mod, uri, outcome: 'rejected', reason: 'No profile' });
			expect(await auditSummaries('request.reject')).toEqual([
				"Rejected did:plc:promoter's listing request for their profile"
			]);
		});

		it('names the requester by handle once the app knows it', async () => {
			await t.accounts.recordLogin({
				did: DJ,
				handle: 'dj.test',
				pdsUrl: null,
				grantedScope: 'atproto',
				spacesCapable: true,
				publicWrites: false
			});
			const request = await claim();
			await t.requests.decide({ actor: mod, uri: request.uri, outcome: 'approved' });
			expect(await auditSummaries('request.approve')).toEqual(["Approved @dj.test's claim for Tresor"]);
		});

		it('needs a reason to turn one down, and refuses a decided one', async () => {
			const request = await claim();

			await expect(t.requests.decide({ actor: mod, uri: request.uri, outcome: 'rejected' })).rejects.toThrow(
				'Give the requester a reason'
			);
			await t.requests.decide({ actor: mod, uri: request.uri, outcome: 'rejected', reason: 'No' });
			await expect(t.requests.decide({ actor: mod, uri: request.uri, outcome: 'approved' })).rejects.toThrow(
				'This request is not waiting for review'
			);
		});
	});

	describe('index', () => {
		it('ignores a URI that is not a space record', async () => {
			await t.requests.index({
				uri: 'at://did:plc:x/app.bsky.feed.post/1',
				cid: 'c',
				repoDid: PROMOTER,
				value: { kind: 'claim', createdAt: nowish() }
			});
			expect(await t.requests.list()).toEqual([]);
		});

		it('keeps a synced claim that names nothing, which approving refuses', async () => {
			const uri = await synced('3knothing', { kind: 'claim', claim: evidence });

			expect(await t.requests.list({ kind: 'claim' })).toEqual([expect.objectContaining({ uri, status: 'pending' })]);
			expect(await t.db.selectFrom('request').select('subjectUri').where('uri', '=', uri).execute()).toEqual([
				{ subjectUri: null }
			]);
			await expect(t.requests.decide({ actor: mod, uri, outcome: 'approved' })).rejects.toThrow(
				'There is nothing to claim'
			);
		});

		it('takes onBehalfOf only from the root, so nobody else files as someone else', async () => {
			const forged = await synced('3forged', { kind: 'claim', space: venue.space, onBehalfOf: DJ });
			expect((await t.requests.get(forged))?.requester.did).toBe(PROMOTER);

			const filed = await claim(LEGACY);
			expect(filed).toMatchObject({ repoDid: ROOT, requester: { did: LEGACY } });
		});

		it('reopens a request sent back for changes only when a later edit syncs', async () => {
			const uri = await synced('3back', { kind: 'claim', space: venue.space, createdAt: '2026-01-01T00:00:00.000Z' });

			await t.requests.applyDecision({
				uri: `${t.spaces.moderation}/${ROOT}/${COLLECTION.decision}/3d`,
				value: {
					request: uri,
					requester: PROMOTER,
					outcome: 'changesRequested',
					reason: 'More',
					decidedBy: MOD,
					createdAt: '2026-01-02T00:00:00.000Z'
				}
			});

			const resync = (updatedAt?: string) =>
				synced('3back', { kind: 'claim', space: venue.space, createdAt: '2026-01-01T00:00:00.000Z', updatedAt });

			const status = async () => (await t.requests.get(uri))?.status;
			await resync();
			expect(await status()).toBe('changes_requested');
			await resync('2026-01-01T12:00:00.000Z');
			expect(await status()).toBe('changes_requested');
			await resync('2026-01-03T00:00:00.000Z');
			expect(await status()).toBe('pending');
		});
	});

	describe('applyDecision', () => {
		const decisionUri = (rkey: string) => `${t.spaces.moderation}/${ROOT}/${COLLECTION.decision}/${rkey}`;

		const decision = (request: string, outcome: string, createdAt: string) => ({
			request,
			requester: PROMOTER,
			outcome,
			decidedBy: MOD,
			createdAt
		});

		it('skips malformed decisions, unknown requests, older decisions, and withdrawn requests', async () => {
			const uri = await synced('3apply', { kind: 'claim', space: venue.space });

			await t.requests.applyDecision({ uri: decisionUri('bad'), value: { request: uri, outcome: 'maybe' } });
			expect((await t.requests.get(uri))?.status).toBe('pending');

			await t.requests.applyDecision({
				uri: decisionUri('elsewhere'),
				value: decision(requestUri('unknown'), 'approved', '2026-01-02T00:00:00.000Z')
			});
			expect(await t.requests.get(requestUri('unknown'))).toBeNull();

			await t.requests.applyDecision({
				uri: decisionUri('new'),
				value: decision(uri, 'rejected', '2026-01-03T00:00:00.000Z')
			});
			await t.requests.applyDecision({
				uri: decisionUri('old'),
				value: decision(uri, 'approved', '2026-01-02T00:00:00.000Z')
			});
			expect(await t.requests.get(uri)).toMatchObject({
				status: 'rejected',
				decision: { at: '2026-01-03T00:00:00.000Z', by: { did: MOD } }
			});

			const withdrawn = await claim();
			await t.requests.withdraw(await t.viewer(DJ), withdrawn.uri);
			await t.requests.applyDecision({
				uri: decisionUri('late'),
				value: decision(withdrawn.uri, 'approved', '2099-01-01T00:00:00.000Z')
			});
			expect((await t.requests.get(withdrawn.uri))?.status).toBe('withdrawn');
		});

		it('shows no decider for a decision that names none', async () => {
			const uri = await synced('3anon', { kind: 'claim', space: venue.space });

			await t.requests.applyDecision({
				uri: decisionUri('anon'),
				value: { ...decision(uri, 'rejected', '2026-01-02T00:00:00.000Z'), decidedBy: '' }
			});

			expect((await t.requests.get(uri))?.decision).toMatchObject({ by: null, at: '2026-01-02T00:00:00.000Z' });
		});
	});

	describe('reads', () => {
		it('lists by exact status, oldest first when pending, and finds nothing for an unknown URI', async () => {
			const on = (rkey: string, day: number) =>
				synced(rkey, { kind: 'claim', space: venue.space, createdAt: `2026-01-0${day}T00:00:00.000Z` });

			const first = await on('3a', 1);
			const second = await on('3b', 2);
			const third = await on('3c', 3);
			await t.requests.withdraw(await t.viewer(PROMOTER), second);

			expect((await t.requests.list({ status: 'pending' })).map((request) => request.uri)).toEqual([first, third]);
			expect((await t.requests.list()).map((request) => request.uri)).toEqual([third, second, first]);
			expect((await t.requests.list({ status: 'withdrawn' })).map((request) => request.uri)).toEqual([second]);
			expect(await t.requests.get(requestUri('nope'))).toBeNull();
			await expect(t.requests.withdraw(await t.viewer(PROMOTER), requestUri('nope'))).rejects.toBeInstanceOf(
				NotFoundError
			);
		});
	});

	describe('deletedAt', () => {
		it('is null while the record is there, and when it was deleted once a decided one is gone', async () => {
			const legacy = await t.viewer(LEGACY);
			const request = await claim(LEGACY);
			await t.requests.decide({ actor: await t.viewer(ADMIN), uri: request.uri, outcome: 'rejected', reason: 'No' });
			expect((await t.requests.get(request.uri))?.deletedAt).toBeNull();

			const before = nowish();
			await t.heldRecords.delete(legacy, request.uri);

			const deletedAt = (await t.requests.get(request.uri))?.deletedAt;
			expect(deletedAt! >= before && deletedAt! <= nowish()).toBe(true);
			expect((await t.requests.list({ requester: LEGACY })).map((view) => view.deletedAt)).toEqual([deletedAt]);
		});
	});
});
