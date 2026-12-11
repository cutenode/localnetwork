import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	CODJ,
	DJ,
	FRIEND,
	kitPageApp,
	PROMOTER,
	pressKitServices,
	preset,
	STRANGER
} from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import { actions as askActions, load as askLoad } from '../../../access/[rkey]/+page.server.ts';
import type { PageServerData } from './$types';
import { actions, load } from './+page.server.ts';

describe("a DJ's press kit's access", () => {
	let f: Awaited<ReturnType<typeof pressKitServices>>;

	beforeEach(async () => {
		f = await pressKitServices();
	});

	afterEach(async () => {
		await f.t.audit.idle();
		await f.t.db.destroy();
	});

	const event = async (did: string, rkey: string, form?: Record<string, string>) => ({
		app: kitPageApp(f.t),
		viewer: await f.t.viewer(did),
		url: `/dashboard/press-kits/${rkey}/access`,
		params: { rkey },
		form
	});

	it('lets someone ask on the ask page, and the people who manage it answer on the access page', async () => {
		const epk = await f.publish(CODJ);

		expect(
			await loadRoute(askLoad, { ...(await event(PROMOTER, epk.rkey)), url: `/dashboard/access/${epk.rkey}` })
		).toMatchObject({
			performer: { name: 'Neon Tide' },
			kitHref: `${f.team.href}/press-kits/${epk.rkey}`,
			access: { kind: 'canAsk' }
		});
		expect(
			await callRoute(askActions.request, await event(PROMOTER, epk.rkey, { message: 'A Friday in March' }))
		).toEqual({
			requested: 'pending'
		});

		const page = await loadRoute<PageServerData>(load, await event(CODJ, epk.rkey));
		expect(page).toMatchObject({
			name: 'Neon Tide',
			editHref: `${f.team.href}/press-kits/${epk.rkey}?edit`,
			requests: [
				{ requester: { did: PROMOTER }, message: 'A Friday in March', status: 'pending', about: { venues: [] } }
			]
		});

		expect(await callRoute(actions.approve, await event(CODJ, epk.rkey, { request: page.requests[0].uri }))).toEqual({
			success: 'Approved. They can see the whole press kit now.'
		});
		expect((await f.t.epks.grants(epk)).map((grant) => grant.subject.did)).toEqual([PROMOTER]);
	});

	it("is a 403 for anyone who doesn't manage it, and sends the people who do from the ask page to it", async () => {
		const epk = await f.publish(CODJ);

		await expect(loadRoute(load, await event(STRANGER, epk.rkey))).rejects.toMatchObject({ status: 403 });
		await expect(
			loadRoute(askLoad, { ...(await event(CODJ, epk.rkey)), url: `/dashboard/access/${epk.rkey}` })
		).rejects.toMatchObject({ status: 303, location: `/dashboard/press-kits/${epk.rkey}/access` });
	});

	it("isn't there to ask on while nobody the performer is has an active account, though its people still answer", async () => {
		const epk = await f.publish(CODJ);
		f.t.accountStatus.set(DJ, 'deactivated');
		f.t.accountStatus.set(CODJ, 'deactivated');
		const ask = { ...(await event(PROMOTER, epk.rkey, {})), url: `/dashboard/access/${epk.rkey}` };

		await expect(loadRoute(askLoad, ask)).rejects.toMatchObject({ status: 404 });
		await expect(callRoute(askActions.request, ask)).rejects.toMatchObject({ status: 404 });
		expect(await f.t.epks.requests(epk)).toEqual([]);
		expect(await loadRoute<PageServerData>(load, await event(CODJ, epk.rkey))).toMatchObject({ name: 'Neon Tide' });
	});

	it('declines a request, and takes away the access of someone let in', async () => {
		const epk = await f.publish(CODJ);
		await f.t.epks.request(await f.t.viewer(PROMOTER), f.kit(epk), {});
		const [request] = await f.t.epks.requests(epk);
		await f.t.epks.invite(await f.t.viewer(CODJ), f.kit(epk), FRIEND);
		const where = async (did: string) => (await f.t.epks.accessState(f.kit(epk), await f.t.viewer(did))).kind;

		expect(await callRoute(actions.decline, await event(CODJ, epk.rkey, { request: request.uri }))).toEqual({
			success: 'Declined.'
		});
		expect(await callRoute(actions.revoke, await event(CODJ, epk.rkey, { subject: FRIEND }))).toEqual({
			success: 'Access removed.'
		});
		expect([await where(PROMOTER), await where(FRIEND)]).toEqual(['declined', 'canAsk']);
	});

	it('lets someone in by their DID, asking for one, and keeps what was typed when it finds nobody', async () => {
		const epk = await f.publish(CODJ);
		const invite = async (handle: string) => callRoute(actions.invite, await event(CODJ, epk.rkey, { handle }));

		expect(await invite(FRIEND)).toEqual({ success: `Added @${FRIEND}.` });
		expect((await f.t.epks.grants(epk)).map((grant) => [grant.subject.did, grant.via])).toEqual([[FRIEND, 'invited']]);
		expect(await invite(' ')).toMatchObject({ status: 400, data: { error: 'Enter a handle', values: { handle: '' } } });
		expect(await invite('nobody.test')).toMatchObject({
			status: 400,
			data: { error: "Couldn't find @nobody.test", values: { handle: 'nobody.test' } }
		});
	});

	it('opens the whole press kit straight away when its rules let the asker in', async () => {
		const epk = await f.publish(CODJ, { access: preset('open') });

		await expect(callRoute(askActions.request, await event(PROMOTER, epk.rkey, { message: '' }))).rejects.toMatchObject(
			{
				status: 303,
				location: `${f.team.href}/press-kits/${epk.rkey}`
			}
		);
		expect((await f.t.epks.grants(epk)).map((grant) => [grant.subject.did, grant.via])).toEqual([[PROMOTER, 'auto']]);
	});
});
