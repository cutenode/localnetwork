import { ACCESS_PRESETS, type EpkAccess, type EpkFields, type EpkPhoto, type EpkView } from '#lib/epk.ts';
import type { ProjectView } from '#lib/types.ts';
import type { AccountStatus } from '../atproto/account-status';
import { createTestServices } from './core';

export const ADMIN = 'did:plc:admin';

export const DJ = 'did:plc:dj';

export const CODJ = 'did:plc:codj';

export const PROMOTER = 'did:plc:promoter';

export const FRIEND = 'did:plc:friend';

export const STRANGER = 'did:plc:stranger';

/** A manager whose PDS can't write to spaces. */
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

/** Services with the project Neon Tide, managed by DJ and CODJ, and helpers for its press kits. */
export async function pressKitServices() {
	const t = await createTestServices({ admins: [ADMIN], capable: [ADMIN, DJ, CODJ, PROMOTER, FRIEND, STRANGER] });
	const admin = await t.viewer(ADMIN);

	const created = await t.projectAdmin.create({
		actor: admin,
		profile: { name: 'Neon Tide', kind: 'solo', genres: ['techno'], location: { city: 'Berlin', country: 'DE' } }
	});

	const fixture = {
		t,
		project: await t.projectAdmin.setManagers({ actor: admin, project: created, managers: [DJ, CODJ] }),

		async setManagers(managers: string[]): Promise<ProjectView> {
			fixture.project = await t.projectAdmin.setManagers({ actor: admin, project: fixture.project, managers });

			return fixture.project;
		},

		/** Sets DJ's and CODJ's account statuses as their PDSes would answer, and has the site ask again. */
		async managersAre(dj: AccountStatus, codj: AccountStatus): Promise<void> {
			t.accountStatus.set(DJ, dj);
			t.accountStatus.set(CODJ, codj);
			await t.accountStatuses.refresh();
		},

		/** The press kit with the project as it is now. */
		kit: (epk: EpkView) => ({ epk, project: fixture.project }),

		/** The published version of the press kit `rkey` (none for a new one), as its editor opens on it. */
		async opened(rkey?: string): Promise<string | undefined> {
			return rkey && (await t.epks.get(fixture.project, rkey))?.epk.cid;
		},

		/** `did` saves a draft of the press kit `rkey` (a new one without it) from the whole form, and publishes it. */
		async publish(did: string, overrides: EpkFields = {}, rkey?: string): Promise<EpkView> {
			const actor = await t.viewer(did);
			const cid = await fixture.opened(rkey);
			const draft = await t.epks.drafts.save(actor, fixture.project, { rkey, cid, values: values(overrides) });
			const result = await t.epks.drafts.publish(actor, fixture.project, draft!.rkey);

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
