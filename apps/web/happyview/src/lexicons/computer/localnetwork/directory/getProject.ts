// One project by URI, else by slug (the oldest wins if a slug repeats), in any status. A miss is an empty object.
//
// With `counts`, it also counts its managers with DJ stats or sets on file, whose records its page streams in after it,
// so it can hold that much room.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getProject';
import {
	byCreated,
	list,
	marks,
	type ProjectView,
	query,
	rootProject,
	rootProjects,
	SET,
	text
} from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';

const DJ_PROFILE = 'computer.localnetwork.dj.profile';

async function djs(project: ProjectView): Promise<number> {
	const managers = list(project.record.managers);

	if (managers.length === 0) return 0;

	const [{ n }] = await query<{ n: number }>(
		`SELECT count(DISTINCT did) AS n FROM happyview_records WHERE collection IN (?, ?) AND did IN (${marks(managers.length)})`,
		[DJ_PROFILE, SET, ...managers]
	);

	return n;
}

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	const uri = text(input.uri);
	const slug = text(input.slug);

	// The db library finds both by an index: a URI by its account, collection and key, a slug among the root's projects.
	const project = uri
		? await rootProject(root, uri)
		: slug
			? (await rootProjects(root, 'slug', slug)).sort(byCreated('oldest'))[0]
			: undefined;

	if (!project || input.counts !== true) return { project };

	return {
		project,
		djs: await djs(project)
	};
}
