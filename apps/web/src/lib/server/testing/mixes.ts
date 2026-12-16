import { sampleReport } from '#lib/mix/sample.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { Mix } from '#lib/types.ts';
import { silentLogger } from '../logger';
import { PlyrClient } from '../plyr';
import { RecordingService } from '../services/recordings';
import { BERLIN } from './performers';
import { DJ, kitPageApp, pressKitServices } from './press-kits';

/**
 * Services for a DJ's mix pages: Neon Tide (DJ under their own name; see pressKitServices) with three mixes: two with a
 * tracklist, the second linking DJ's set `set`, and one without. Their tracklists are in their own repo.
 */
export async function mixPageServices() {
	const f = await pressKitServices();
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
		basics: { name: 'Neon Tide', location: BERLIN },
		performer,
		takesInquiries: true,
		avatar: 'keep',
		tracklists,
		swap: (await t.profiles.get(DJ))!.cid
	});

	return {
		...f,
		set,
		/** The mixes as their record holds them now, with their tracklists. */
		async mixes(): Promise<Mix[]> {
			return (await t.profiles.get(DJ))?.record.performer?.mixes ?? [];
		},
		/**
		 * The app as the mix pages read it, with a plyr.fm that has no tracks, and no link-preview clips, which aren't made
		 * either: drawing them is CPU the page tests don't need (routes/og/clips.test.ts makes them).
		 */
		app: () => ({
			...kitPageApp(t),
			clips: { stored: async () => false, warm: async () => {} },
			recordings: new RecordingService(
				t.indexedRepo,
				new PlyrClient(silentLogger, async () => new Response('{}', { status: 404 })),
				async () => true,
				silentLogger
			)
		})
	};
}
