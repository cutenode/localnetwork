import { soon } from '#lib/server/home.ts';
import { requireViewer } from '#lib/server/http.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = requireViewer(locals, url);
	const { threads, performerCount, performers } = await locals.app.bookings.listFor(viewer.did);

	// The threads are the site's own and show at once; the directory only adds who they're with, which stream if it's slow.
	// Each says what tells it apart when another shares its name, for the filter.
	const named = performers.then(async (found) => {
		if (!found) return found;
		const detailed = await locals.app.performerRegistry.withDetails([...found.values()]);

		return new Map([...found.keys()].map((space, index) => [space, detailed[index]]));
	});

	const names = await soon(
		named.catch((error) => {
			locals.log.warn("couldn't read who booking threads are with", { err: error });

			return null;
		})
	);

	return { threads, performerCount, names: names.value };
};
