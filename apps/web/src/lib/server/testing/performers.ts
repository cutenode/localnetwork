import { performerUri } from '#lib/server/performer-uri.ts';
import type { Location, PerformerSection } from '#lib/types.ts';
import type { createTestServices } from './core';

type Services = Awaited<ReturnType<typeof createTestServices>>;

/** Berlin, with its coordinates, where the test performers are. */
export const BERLIN = { city: 'Berlin', country: 'DE', latE6: 52_520_000, lngE6: 13_405_000 } satisfies Location;

/** Gives the city `place` names a point at its coordinates, as the city search does when someone picks it. */
export const givePoint = (t: Services, place: Location & { latE6: number; lngE6: number }) =>
	t.points.record([{ label: place.city, ...place }]);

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
