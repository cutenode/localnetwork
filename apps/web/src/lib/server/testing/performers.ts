import { ADDRESS } from '#lib/places.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { Address, PerformerSection, RecordLocation } from '#lib/types.ts';
import type { CityPoint } from '../services/city-points';
import type { createTestServices } from './core';

type Services = Awaited<ReturnType<typeof createTestServices>>;

/** Berlin, where the test performers are, as a profile names it. */
export const BERLIN = { $type: ADDRESS, locality: 'Berlin', country: 'DE' } satisfies Address;

/** Berlin's coordinates. */
export const BERLIN_POINT: CityPoint = { latE6: 52_520_000, lngE6: 13_405_000 };

/** Gives the city `address` names a point (Berlin's unless given), as the city search does when someone picks it. */
export const givePoint = (t: Services, address: Address & { locality: string }, point = BERLIN_POINT) =>
	t.points.record([{ label: address.locality, city: address.locality, ...address, ...point }]);

/**
 * `did` as a DJ Find DJs lists: signed in under `handle`, with a profile named `name` in `location` (Berlin unless
 * given) that has the performer section on (`performer`, techno unless given), taking inquiries unless
 * `takesInquiries` is false, under `alias` when given, and listed by `admin`, who has to be staff. Returns the DJ's
 * performer URI.
 */
export async function listedDj(
	t: Services,
	admin: string,
	did: string,
	options: {
		name: string;
		handle?: string;
		location?: RecordLocation;
		performer?: PerformerSection;
		alias?: string;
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
		alias: options.alias,
		avatar: 'keep',
		swap: null
	});
	await t.djListings.list(await t.viewer(admin), did);

	return performerUri(t.core.rootDid, { kind: 'dj', did });
}
