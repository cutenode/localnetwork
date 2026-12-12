import { unlessOffline } from '#lib/server/happyview/offline.ts';
import { pageMeta } from '#lib/server/meta.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
	const { performers, config } = locals.app;

	return {
		// Streamed, so the two doors paint before the directory answers. Null when it's offline.
		stats: unlessOffline(locals.log, async () => {
			const { total, cityCount } = await performers.stats();

			return { djs: total, cities: cityCount };
		}),
		meta: pageMeta(config.publicUrl, {
			title: 'Who Local Network is for',
			description: 'DJs get found and booked. Promoters find DJs who fit the night. Pick your side.',
			path: '/for'
		})
	};
};
