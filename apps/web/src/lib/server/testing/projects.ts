import type { ProjectView } from '#lib/types.ts';
import type { AccountStatus } from '../atproto/account-status';
import { createTestServices } from './core';
import { ADMIN, CODJ, DJ, FRIEND, PROMOTER, STRANGER } from './press-kits';

/** Services with the project Neon Tide, managed by DJ and CODJ. */
export async function projectServices() {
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
		}
	};

	return fixture;
}
