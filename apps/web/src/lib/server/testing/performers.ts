import { performerUri } from '#lib/server/performer-uri.ts';
import type { Location, PerformerSection } from '#lib/types.ts';
import { createTestServices } from './core';

type Services = Awaited<ReturnType<typeof createTestServices>>;

/** Berlin, with its coordinates, where the test performers are. */
export const BERLIN: Location = { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 };

/**
 * `did` as a DJ Find DJs lists: signed in under `handle`, with a profile named `name` in `location` (Berlin unless
 * given) that has the performer section on (`performer`, techno unless given), taking inquiries unless
 * `takesInquiries` is false, and listed by `admin`, who has to be staff. Returns the DJ's performer URI.
 */
export async function listedDj(
	t: Services,
	admin: string,
	did: string,
	options: {
		name: string;
		handle?: string;
		location?: Location;
		performer?: PerformerSection;
		takesInquiries?: boolean;
	}
): Promise<string> {
	await t.accounts.recordLogin({
		did,
		handle: options.handle ?? null,
		pdsUrl: null,
		grantedScope: 'atproto',
		spacesCapable: true,
		publicWrites: true
	});
	await t.profiles.save(await t.viewer(did), {
		basics: { name: options.name, location: options.location ?? BERLIN },
		performer: options.performer ?? { genres: ['techno'] },
		takesInquiries: options.takesInquiries ?? true,
		avatar: 'keep',
		swap: null
	});
	await t.djListings.list(await t.viewer(admin), did);

	return performerUri(t.core.rootDid, { kind: 'dj', did });
}

/**
 * Services with `dj` listed as Neon Tide by `admin`, their own space started, and `manager` in it as a manager when
 * there is one. Every account in `capable` can write to spaces. Returns the services, the DJ's team and their space.
 */
export async function djServices(options: { admin: string; dj: string; manager?: string; capable: string[] }) {
	const { admin, dj, manager } = options;
	const t = await createTestServices({ admins: [admin], capable: options.capable });
	await listedDj(t, admin, dj, { name: 'Neon Tide' });
	const team = await t.teams.ensureDjSpace(await t.viewer(dj), dj);
	const space = (await t.performerRegistry.forDj(dj))!.space;

	if (manager) await t.sharedSpaces.addPerson(await t.viewer(admin), space, { did: manager, role: 'manager' });

	return { t, team, space };
}
