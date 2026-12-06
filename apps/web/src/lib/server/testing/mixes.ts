import { sampleReport } from '#lib/mix/sample.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { Mix } from '#lib/types.ts';
import type { ResolvedIdentity } from '../atproto/identity';
import { silentLogger } from '../logger';
import { PlyrClient } from '../plyr';
import { RateLimiter } from '../rate-limit';
import { RecordingService } from '../services/recordings';
import { PUBLIC_URL } from './core';
import { DJ, STRANGER } from './press-kits';
import { projectServices } from './projects';

/** The accounts' handles, verified both ways, as the identity resolver reports them. */
const HANDLES = new Map([
	[DJ, 'dj.test'],
	[STRANGER, 'stranger.test']
]);

/**
 * Services for a DJ's mix pages: DJ's profile as Neon Tide, a DJ in Berlin, with three mixes: two with a tracklist, the
 * second linking DJ's set `set`, and one without. Their tracklists are in their own repo.
 */
export async function mixPageServices() {
	const f = await projectServices();
	const { t } = f;

	const set = await t.net.client(DJ).putRecord({
		collection: COLLECTION.djSet,
		rkey: '3kset',
		record: {
			$type: COLLECTION.djSet,
			title: 'Closing',
			date: '2026-09-01',
			tracks: [{}],
			createdAt: '2026-09-02T00:00:00Z'
		}
	});

	const tracklist = { bytes: new TextEncoder().encode(JSON.stringify(sampleReport)), mimeType: 'application/json' };

	const mixes: Mix[] = [
		{ title: 'Late Room', url: 'https://mixes.test/late-room' },
		{ title: 'Warehouse', url: 'https://mixes.test/warehouse', set },
		{ title: 'No tracklist', url: 'https://mixes.test/plain' }
	];

	const performer = { genres: ['techno'], mixes };
	const tracklists = [tracklist, tracklist];

	await t.profiles.save(await t.viewer(DJ), {
		basics: { name: 'Neon Tide', location: { city: 'Berlin', country: 'DE' } },
		performer,
		takesInquiries: true,
		avatar: 'keep',
		tracklists,
		swap: null
	});

	return {
		...f,
		set,
		/** The mixes as their record holds them now, with their tracklists. */
		async mixes(): Promise<Mix[]> {
			return (await t.profiles.get(DJ))?.record.performer?.mixes ?? [];
		},
		/**
		 * The app as the mix pages read it: the services, with an identity resolver over the accounts' handles, the site's
		 * address, and a plyr.fm that has no tracks.
		 */
		app: () => ({
			...t,
			config: { publicUrl: PUBLIC_URL },
			identity: {
				resolve: async (did: string): Promise<ResolvedIdentity> => {
					if (!HANDLES.has(did)) throw new Error(`could not resolve ${did}`);

					return {
						did,
						handle: HANDLES.get(did) ?? null,
						pds: 'https://pds.test',
						signingKey: 'did:key:z',
						kemKey: null
					};
				},
				resolveHandle: async (handle: string) => [...HANDLES].find(([, known]) => known === handle)?.[0] ?? null
			},
			limits: { profileMisses: new RateLimiter(30, 30 / 600) },
			recordings: new RecordingService(
				t.indexedRepo,
				new PlyrClient(silentLogger, async () => new Response('{}', { status: 404 })),
				async () => true,
				silentLogger
			)
		})
	};
}
