import { requireViewer } from '#lib/server/http.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url, parent }) => {
	const { project } = await parent();
	const viewer = requireViewer(locals, url);
	const { app } = locals;

	const [managers, pendingUpdate] = await Promise.all([
		app.accounts.views(project.managers),
		app.requests.openUpdate(project.uri, viewer.did)
	]);

	// The layout's requireManager let only this project's managers through.
	const own = managers.get(viewer.did);

	return {
		managers: project.managers.map((did) => managers.get(did)),
		stats: app.dj.fresh([own]) ?? app.dj.activity([own]),
		pendingUpdate
	};
};
