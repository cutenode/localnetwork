import { afterEach, beforeEach, expect, it } from 'vitest';
import { CODJ, DJ, kitPageApp, PROMOTER, pressKitServices, preset, values } from '#lib/server/testing/press-kits.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import { GET } from './+server.ts';

let f: Awaited<ReturnType<typeof pressKitServices>>;

beforeEach(async () => {
	f = await pressKitServices();
});

afterEach(async () => {
	await f.t.audit.idle();
	await f.t.db.destroy();
});

/** What the photo route answers `did` (signed out without one) with for `cid` in DJ's press kit `rkey`. */
const get = async (did: string | null, rkey: string, cid: string, query = '') =>
	callRoute(GET, {
		app: kitPageApp(f.t),
		viewer: did ? await f.t.viewer(did) : null,
		url: `/@dj.test/press-kits/${rkey}/photos/${cid}${query}`,
		params: { handle: 'dj.test', rkey, cid }
	});

/** The bytes a response carries, as text. */
const body = async (response: Response) => new TextDecoder().decode(await response.arrayBuffer());

it('serves a public photo to anyone, cached for a day', async () => {
	const photo = await f.photo(DJ, 'Live at the warehouse');
	const epk = await f.publish(DJ, { photos: [photo] });

	const response = await get(null, epk.rkey, photo.image.ref.$link);

	expect(response.headers.get('cache-control')).toBe('public, max-age=86400, immutable');
	expect(await body(response)).toBe('Live at the warehouse');
});

it('serves a private photo only to someone let in, privately', async () => {
	const photo = await f.photo(DJ, 'Soundcheck');
	const epk = await f.publish(DJ, { access: preset('open'), content: { ...values().content, photos: [photo] } });
	const cid = photo.image.ref.$link;

	await expect(get(null, epk.rkey, cid)).rejects.toMatchObject({ status: 404 });
	await expect(get(PROMOTER, epk.rkey, cid)).rejects.toMatchObject({ status: 404 });

	await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});
	const response = await get(PROMOTER, epk.rkey, cid);

	expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
	expect(await body(response)).toBe('Soundcheck');
});

it("serves a photo from the viewer's draft to the people who manage the press kits, privately", async () => {
	const photo = await f.photo(DJ, 'Backstage at the warehouse');
	const draft = await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, { values: values({ photos: [photo] }) });

	const response = await get(DJ, draft!.rkey, photo.image.ref.$link);

	expect(response.headers.get('cache-control')).toBe('private, max-age=3600');
	expect(await body(response)).toBe('Backstage at the warehouse');
});

it('serves them a private photo of the published press kit past their own draft, as a download when asked', async () => {
	const photo = await f.photo(DJ, 'Soundcheck');
	const content = { ...values().content, photos: [photo] };
	const epk = await f.publish(DJ, { content });
	// A draft of the other fields doesn't hide the published photos.
	await f.t.epks.drafts.save(await f.t.viewer(CODJ), f.team, {
		rkey: epk.rkey,
		cid: epk.cid,
		values: values({ headline: 'Changed', content })
	});

	const response = await get(CODJ, epk.rkey, photo.image.ref.$link, '?download');

	expect(response.headers.get('content-disposition')).toBe('attachment');
	expect(await body(response)).toBe('Soundcheck');
});

it("answers a photo the press kit doesn't hold, or a press kit that isn't there, with a 404", async () => {
	const epk = await f.publish(DJ);
	const draft = await f.t.epks.drafts.save(await f.t.viewer(DJ), f.team, { values: values({ title: 'Festivals' }) });
	const stray = (await f.photo(DJ, 'Not in the press kit')).image.ref.$link;

	await expect(get(DJ, draft!.rkey, stray)).rejects.toMatchObject({ status: 404 });
	await expect(get(DJ, epk.rkey, stray)).rejects.toMatchObject({ status: 404 });
	await expect(get(PROMOTER, epk.rkey, stray)).rejects.toMatchObject({ status: 404 });
	await expect(get(PROMOTER, '3lbnxyk5m2s2a', stray)).rejects.toMatchObject({ status: 404 });
});

it("serves no photo while the DJ's account isn't active", async () => {
	const photo = await f.photo(DJ, 'Live at the warehouse');
	const epk = await f.publish(DJ, { photos: [photo] });
	await f.managersAre('deactivated', 'active');

	await expect(get(null, epk.rkey, photo.image.ref.$link)).rejects.toMatchObject({
		status: 404,
		body: { title: "@dj.test isn't active" }
	});
});
