import { error } from '@sveltejs/kit';
import { UserError } from '#lib/server/core.ts';
import { cacheBriefly } from '#lib/server/http.ts';
import { listed, projectMixMeta } from '#lib/server/meta.ts';
import { projectRecords } from '#lib/server/meta-records.ts';
import { hideInactiveProject } from '#lib/server/project-page.ts';
import { mixRecording, projectPage } from '#lib/server/structured-data.ts';
import type { PageServerLoad } from './$types';

/** A mix's tracklist (a locallibrary mix report), by the mix's position on the profile. */
export const load: PageServerLoad = async (event) => {
	const { params, locals } = event;
	const { app, viewer } = locals;
	const project = await app.projects.bySlug(params.slug);

	if (!project) error(404, 'No project with that name');
	const isManager = !!viewer && project.managers.includes(viewer.did);
	const canEdit = isManager || !!viewer?.isStaff;

	if (project.status !== 'active' && !canEdit) error(404, 'No project with that name');
	await hideInactiveProject(app, project);

	const n = Number(params.n);
	const mix = Number.isInteger(n) && n >= 1 ? project.profile.mixes?.[n - 1] : undefined;

	if (!mix?.tracklist) error(404, 'This mix has no tracklist');

	try {
		const report = await app.tracklists.published(mix.tracklist, app.core.rootDid);

		// The layout's data is in the page, and a signed-in visitor's viewer and flags are theirs alone. Its managers and
		// staff, who can change the project, get it uncached.
		if (project.status === 'active') cacheBriefly(event, 300, canEdit ? ['page.edit'] : []);

		return {
			project: { slug: project.slug, name: project.profile.name, avatarUrl: project.avatarUrl, status: project.status },
			mix: { title: mix.title, url: mix.url, set: mix.set },
			// Streamed, so the report shows while the directory looks up the set.
			sets: mix.set ? app.sets.linked([mix.set]) : undefined,
			// What the player plays, streamed too: the mix's or its linked set's recording may be asked of plyr.fm.
			source: app.recordings.forMix(mix, locals.flags),
			n,
			report,
			meta: await listed(locals, projectMixMeta(app.config.publicUrl, project, mix, n, report.plays.length), {
				// The mix lives in the project's record, so the project is the record that takes this page down.
				records: () => projectRecords(app.requests, project, { alternate: [mix.set?.uri] }),
				jsonLd: mixRecording(projectPage(project), mix, report)
			})
		};
	} catch (cause) {
		if (cause instanceof UserError) error(cause.status, cause.message);
		throw cause;
	}
};
