import { ACCESS_PRESETS, type EpkAccess, type EpkFields, type EpkPhoto, type EpkView } from '#lib/epk.ts';
import type { PerformerTeam } from '#lib/types.ts';
import type { AccountStatus } from '../atproto/account-status';
import type { ResolvedIdentity } from '../atproto/identity';
import { silentLogger } from '../logger';
import { RateLimiter } from '../rate-limit';
import { DjService } from '../services/dj';
import { createTestServices, PUBLIC_URL } from './core';
import { listedDj } from './performers';

export const ADMIN = 'did:plc:admin';

export const DJ = 'did:plc:dj';

export const CODJ = 'did:plc:codj';

export const PROMOTER = 'did:plc:promoter';

export const FRIEND = 'did:plc:friend';

export const STRANGER = 'did:plc:stranger';

/** Someone whose PDS can't write to spaces. */
export const NO_SPACES = 'did:plc:nospaces';

export const preset = (id: string): EpkAccess => ACCESS_PRESETS.find((entry) => entry.id === id)!.access;

/** A whole press kit form's values. */
export const values = (overrides: EpkFields = {}): EpkFields => ({
	title: 'Clubs',
	headline: 'Rolling techno for late rooms',
	bio: 'Short bio',
	access: preset('review'),
	mixes: [{ title: 'Public mix', url: 'https://soundcloud.com/dj/public' }],
	content: {
		bio: 'The long bio',
		mixes: [{ title: 'Promo', url: 'https://soundcloud.com/dj/promo' }],
		contact: { email: 'book@dj.test' },
		techRider: '2x CDJ-3000'
	},
	...overrides
});

/**
 * Services with the DJ Neon Tide, whose press kits DJ and CODJ manage, and helpers for them: DJ under their own name,
 * listed in Find DJs, with their own space and CODJ in it as a manager.
 */
export async function pressKitServices() {
	const t = await createTestServices({
		admins: [ADMIN],
		capable: [ADMIN, DJ, CODJ, PROMOTER, FRIEND, STRANGER],
		flagOverrides: { spacePages: true }
	});

	const admin = await t.viewer(ADMIN);
	await listedDj(t, ADMIN, DJ, { name: 'Neon Tide' });
	const { uri } = await t.teams.ensureDjSpace(await t.viewer(DJ), DJ);
	const space = (await t.performerRegistry.forDj(DJ))!.space;
	await t.sharedSpaces.addPerson(admin, space, { did: CODJ, role: 'manager' });

	const current = async (): Promise<PerformerTeam> => (await t.teams.byUri(uri))!;

	const fixture = {
		t,
		/** The performer's space, where its people are. */
		space,
		team: await current(),

		/** Adds `did` to the performer's space as a manager, who manages its press kits. */
		async addManager(did: string): Promise<PerformerTeam> {
			await t.sharedSpaces.addPerson(admin, space, { did, role: 'manager' });
			fixture.team = await current();

			return fixture.team;
		},

		/** Takes `did` out of the performer's space. */
		async removePerson(did: string): Promise<PerformerTeam> {
			await t.sharedSpaces.removePerson(admin, space, did);
			fixture.team = await current();

			return fixture.team;
		},

		/** Sets DJ's and CODJ's account statuses as their PDSes would answer, and has the site ask again. */
		async managersAre(dj: AccountStatus, codj: AccountStatus): Promise<void> {
			t.accountStatus.set(DJ, dj);
			t.accountStatus.set(CODJ, codj);
			await t.accountStatuses.refresh();
		},

		/** The press kit with the performer as it is now. */
		kit: (epk: EpkView) => ({ epk, owner: fixture.team }),

		/** The published version of the press kit `rkey` (none for a new one), as its editor opens on it. */
		async opened(rkey?: string): Promise<string | undefined> {
			return rkey && (await t.epks.get(fixture.team, rkey))?.epk.cid;
		},

		/** `did` saves a draft of the press kit `rkey` (a new one without it) from the whole form, and publishes it. */
		async publish(did: string, overrides: EpkFields = {}, rkey?: string): Promise<EpkView> {
			const actor = await t.viewer(did);
			const cid = await fixture.opened(rkey);
			const draft = await t.epks.drafts.save(actor, fixture.team, { rkey, cid, values: values(overrides) });
			fixture.team = await current();
			const result = await t.epks.drafts.publish(actor, fixture.team, draft!.rkey);

			if (result.kind === 'conflict')
				throw new Error(`conflicts on ${result.conflicts.map((c) => c.field).join(', ')}`);

			return result.epk;
		},

		/** A photo uploaded to `did`'s repo. */
		async photo(did: string, name: string): Promise<EpkPhoto> {
			return { image: await t.net.client(did).uploadBlob(new TextEncoder().encode(name), 'image/png'), alt: name };
		}
	};

	return fixture;
}

/** The accounts' handles, verified both ways, as the identity resolver reports them. */
const HANDLES = new Map([
	[DJ, 'dj.test'],
	[CODJ, 'codj.test'],
	[PROMOTER, 'promoter.test'],
	[STRANGER, 'stranger.test']
]);

/**
 * The app as the press kit pages read it: the services, with an identity resolver over the accounts' handles (for
 * pages under `/@<handle>`), DJs' own records, and the site's address.
 */
export const kitPageApp = (t: Awaited<ReturnType<typeof createTestServices>>) => ({
	...t,
	config: { publicUrl: PUBLIC_URL },
	identity: {
		resolve: async (did: string): Promise<ResolvedIdentity> => {
			if (!HANDLES.has(did)) throw new Error(`could not resolve ${did}`);

			return { did, handle: HANDLES.get(did) ?? null, pds: 'https://pds.test', signingKey: 'did:key:z', kemKey: null };
		},
		resolveHandle: async (handle: string) => [...HANDLES].find(([, known]) => known === handle)?.[0] ?? null
	},
	dj: new DjService(t.indexedRepo, silentLogger),
	limits: { profileMisses: new RateLimiter(30, 30 / 600) }
});
