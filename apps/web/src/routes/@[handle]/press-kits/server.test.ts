import { expect, it } from 'vitest';
import { callRoute } from '#lib/testing/route-event.ts';
import { GET } from './+server.ts';

it("sends a DJ's press kits to the tab on their profile", async () => {
	await expect(callRoute(GET, { url: '/@dj.test/press-kits', params: { handle: 'dj.test' } })).rejects.toMatchObject({
		status: 308,
		location: '/@dj.test?tab=press-kits'
	});
});
