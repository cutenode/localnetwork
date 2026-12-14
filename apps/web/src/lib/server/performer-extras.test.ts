import { afterEach, beforeEach, expect, it } from 'vitest';
import { silentLogger } from './logger';
import { loadProfilePage } from './profile-page';
import { DJ, kitPageApp, pressKitServices } from './testing/press-kits';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
	// Signed in under the handle their profile goes by, which their press kits' links use.
	await f.t.accounts.recordLogin({
		did: DJ,
		handle: 'dj.test',
		pdsUrl: null,
		grantedScope: 'atproto',
		spacesCapable: true,
		publicWrites: true
	});
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** What a DJ's profile page at `/@dj.test` loads with its press kits tab open, for someone signed out. */
const profile = async () =>
	// SAFETY: the loader reads only these services, the viewer and the logger from locals.
	loadProfilePage(
		{ app: kitPageApp(f.t), viewer: null, log: silentLogger } as never,
		'dj.test',
		'?tab=press-kits',
		'203.0.113.1'
	);

it("lists a DJ's published press kits as cards under their profile, beside their next shows", async () => {
	const clubs = await f.publish(DJ);
	const festivals = await f.publish(DJ, { title: 'Festivals', headline: 'Big rooms' });

	expect(await profile()).toMatchObject({
		pressKits: [
			{ uri: festivals.uri, href: `/@dj.test/press-kits/${festivals.rkey}`, title: 'Festivals', headline: 'Big rooms' },
			{ uri: clubs.uri, href: `/@dj.test/press-kits/${clubs.rkey}`, title: 'Clubs', access: 'You approve everyone' }
		],
		shows: []
	});
});
