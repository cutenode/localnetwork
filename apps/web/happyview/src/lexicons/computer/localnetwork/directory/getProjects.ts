// Projects by URI in any status, in the order asked for, each once. Unknown URIs are left out.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getProjects';
import { inOrder, type ProjectView, rootProject } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	const uris = [...new Set(input.uris)];
	const found = await Promise.all(uris.map((uri) => rootProject(root, uri)));
	const byUri = new Map<string, ProjectView>();

	for (const project of found) if (project) byUri.set(project.uri, project);

	return { projects: inOrder(input.uris, byUri) };
}
