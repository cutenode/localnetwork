// Search published projects. SQL applies the cheap filters (status, place, kind, fee tier, managers, a bounding box,
// and a substring prefilter per search word); the script applies genres, formats, set types, exact distance, and
// word-prefix matching, then ranks and pages.
import type { QueryCtx } from 'happyview:ctx';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.searchProjects';
import { integer, marks, type ProjectView, projects, type SqlValue, text, unclaimed } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { distanceKm, meters, point, withinBox } from '../../../../lib/geo';
import {
	inFeeTiers,
	type Item,
	performerFilter,
	relevance,
	searchPage,
	searchSort,
	terms
} from '../../../../lib/search';

const NAME = `(record::jsonb #>> '{profile,name}')`;

const BY_NAME = ` ORDER BY lower(${NAME} COLLATE "C"), ${NAME} COLLATE "C", uri COLLATE "C"`;

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const where: string[] = [];
	const args: SqlValue[] = [];

	const filter = (clause: string, values: readonly SqlValue[] = []) => {
		where.push(` AND ${clause}`);
		args.push(...values);
	};

	const status = text(input.status);

	if (status) filter(`record::jsonb ->> 'status' = ?`, [status]);
	else if (input.includeInactive !== true) filter(`record::jsonb ->> 'status' = 'active'`);

	const country = text(input.country);

	if (country)
		filter(`upper((record::jsonb #>> '{profile,location,country}') COLLATE "C") = upper((?::text) COLLATE "C")`, [
			country
		]);

	const kinds = input.kinds ?? [];
	const tiers = input.feeTiers ?? [];

	if (kinds.length > 0) filter(`record::jsonb #>> '{profile,kind}' IN (${marks(kinds.length)})`, kinds);

	if (tiers.length > 0) {
		const { clause, values } = inFeeTiers('record', 'profile,fees', tiers, 'profile,fee');

		filter(clause, values);
	}

	if (input.unclaimed === true) filter(unclaimed('record'));

	const manager = text(input.manager);

	if (manager) filter(`record::jsonb -> 'managers' @> jsonb_build_array(?::text)`, [manager]);

	const needles: string[] = [];

	for (const term of terms(text(input.q) ?? '')) {
		needles.push(` ${term}`);
		// Every word appears somewhere in the record's JSON, a superset of the word-prefix match after. ILIKE under "C"
		// ignores ASCII case only, as terms() lowers.
		filter('record COLLATE "C" ILIKE ?', [`%${term}%`]);
	}

	const near = point(input.latE6, input.lngE6);
	const radius = integer(input.radiusKm) ?? 50;

	if (near) {
		const { clause, values } = withinBox(near, radius, 'record', 'profile,location');

		filter(clause, values);
	}

	const wanted = performerFilter(input);
	const sort = searchSort(input, needles, near);

	// SQL sorts by name or newest first; searchPage keeps that order for ties.
	const found = await projects(rootDid(ctx.env), where.join(''), args, sort === 'name' ? BY_NAME : undefined);
	const items: Item<ProjectView>[] = [];

	for (const [i, project] of found.entries()) {
		const { profile } = project.record;

		if (!wanted(profile)) continue;

		// The bounding box kept only projects with both coordinates.
		const km = near && distanceKm(near, profile.location.latE6!, profile.location.lngE6!);

		const rank =
			km === undefined || km <= radius ? (needles.length === 0 ? 0 : relevance(profile, needles)) : undefined;

		if (rank === undefined) continue;

		items.push({ view: { ...project, distanceM: km === undefined ? undefined : meters(km) }, km, rank, i });
	}

	const { page, total, cursor } = searchPage(items, sort, input, needles);

	return { projects: page, total, cursor };
}
