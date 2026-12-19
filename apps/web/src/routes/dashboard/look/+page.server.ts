import { act, requireFlag, requireViewer, text } from '#lib/server/http.ts';
import { MAX_LENGTH } from '#lib/theme/code.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * Where someone gives their pages a look: their saved theme records, the one their profile uses, and their profile's
 * name and genres for the preview. Behind themeEditor while it's new.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	requireFlag(locals, 'themeEditor');
	const viewer = requireViewer(locals, url);
	const { app } = locals;
	const [editor, profile] = await Promise.all([app.themes.editor(viewer.did), app.profiles.get(viewer.did)]);

	return {
		editor,
		owner: {
			name: profile?.record.basics.name || viewer.handle || 'You',
			handle: viewer.handle,
			avatarUrl: profile?.avatarUrl ?? null,
			genres: profile?.record.performer?.genres?.slice(0, 3) ?? []
		}
	};
};

export const actions: Actions = {
	/** Publishes the look the code describes and points the profile at it. The server reads the code again itself. */
	publish: async ({ locals, url, request }) => {
		requireFlag(locals, 'themeEditor');
		const viewer = requireViewer(locals, url);
		const form = await request.formData();
		const code = text(form, 'code', MAX_LENGTH + 1);
		const rkey = text(form, 'rkey', 512) || null;
		const swap = text(form, 'swap', 200);

		return act(
			async () => {
				await locals.app.themes.publish(viewer, { code, rkey, swap });

				return { success: 'Published. Your pages use this look now.' };
			},
			{ code }
		);
	}
};
