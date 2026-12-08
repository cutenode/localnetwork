// One project by URI, else by slug (the oldest wins if a slug repeats), in any status. A miss is an empty object.
//
// With `counts`, it also counts what the project's pages stream in after it, so they can hold that much room: its press
// kits, by the root or a current manager (the ones the epk script keeps), once each by record key since a press kit keeps
// its key when it moves to the root, its upcoming shows, and its managers with DJ stats or sets on file.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getProject';
import {
	byCreated,
	EPK,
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
import { showCount, UPCOMING } from '../../../../lib/shows';

const DJ_PROFILE = 'computer.localnetwork.dj.profile';

async function pressKits(root: string, project: ProjectView): Promise<number> {
	const managers = list(project.record.managers);

	const [{ n }] = await query<{ n: number }>(
		`SELECT count(DISTINCT rkey) AS n FROM happyview_records` +
			` WHERE collection = ? AND record::jsonb ->> 'project' = ? AND did IN (${marks(managers.length + 1)})`,
		[EPK, project.uri, root, ...managers]
	);

	return n;
}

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
		pressKits: await pressKits(root, project),
		upcomingShows: await showCount(root, `${UPCOMING} AND s.record::jsonb ->> 'project' = ?`, [project.uri]),
		djs: await djs(project)
	};
}
