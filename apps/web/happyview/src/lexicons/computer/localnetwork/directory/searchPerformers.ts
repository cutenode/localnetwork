// Search performers: active published projects, and DJs whose profile has the performer section on and that the root
// lists (a computer.localnetwork.listing.profile keyed by their DID).
//
// Both are filtered and ranked the way searchProjects does projects. A DJ's profile counts as a solo act, and when its performer section names no genres, it's searched by
// the genres the DJ plays most, from their computer.localnetwork.dj.profile. A listed DJ who also manages a solo project
// alone shows once, as their profile.
import type { QueryCtx } from 'happyview:ctx';
import type { performerView, profileView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.searchPerformers';
import { asciiLower, compareBytes } from '../../../../lib/checks';
import {
	integer,
	listedDjs,
	managersOf,
	marks,
	type ProjectView,
	projects,
	type SqlValue,
	text,
	unclaimed
} from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { distanceKm, meters, point, withinBox } from '../../../../lib/geo';
import { listedProfiles, searched } from '../../../../lib/performers';
import {
	inFeeTiers,
	type Item,
	type Performer,
	performerFilter,
	relevance,
	searchPage,
	searchSort,
	terms
} from '../../../../lib/search';

const PROJECTS_BY_NAME =
	` ORDER BY lower((record::jsonb #>> '{profile,name}') COLLATE "C"),` +
	` (record::jsonb #>> '{profile,name}') COLLATE "C", uri COLLATE "C"`;

/** A result that passed every filter, with what merging the two kinds reads. */
type Kept<View> = Omit<Item<View>, 'i'> & { name: string; at: string; uri: string };

/** Whether search result `a` comes before `b` by name or newest first (`order`), as SQL ordered each kind. */
function before<A, B>(a: Kept<A>, b: Kept<B>, order: string): boolean {
	if (order === 'name') {
		const [x, y] = [asciiLower(a.name), asciiLower(b.name)];

		if (x !== y) return compareBytes(x, y) < 0;

		if (a.name !== b.name) return compareBytes(a.name, b.name) < 0;
	} else if (a.at !== b.at) {
		return compareBytes(a.at, b.at) > 0;
	}

	return compareBytes(a.uri, b.uri) < 0;
}

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	const projectWhere = [` AND record::jsonb ->> 'status' = 'active'`];
	const projectArgs: SqlValue[] = [];
	const profileWhere: string[] = [];
	const profileArgs: SqlValue[] = [];

	const project = (clause: string, values: readonly SqlValue[] = []) => {
		projectWhere.push(` AND ${clause}`);
		projectArgs.push(...values);
	};

	const profile = (clause: string, values: readonly SqlValue[] = []) => {
		profileWhere.push(` AND ${clause}`);
		profileArgs.push(...values);
	};

	const country = text(input.country);

	if (country) {
		project(`upper((record::jsonb #>> '{profile,location,country}') COLLATE "C") = upper((?::text) COLLATE "C")`, [
			country
		]);
		profile(`upper((p.record::jsonb #>> '{basics,location,country}') COLLATE "C") = upper((?::text) COLLATE "C")`, [
			country
		]);
	}

	const kinds = input.kinds ?? [];
	const tiers = input.feeTiers ?? [];

	if (kinds.length > 0) project(`record::jsonb #>> '{profile,kind}' IN (${marks(kinds.length)})`, kinds);

	const withProfiles = (kinds.length === 0 || kinds.includes('solo')) && input.unclaimed !== true;

	if (input.unclaimed === true) project(unclaimed('record'));

	const djs = withProfiles ? await listedDjs(root) : [];

	// A solo project its one manager stands behind as a listed DJ is them, so it gives way to their profile.
	if (djs.length > 0)
		project(
			`NOT (record::jsonb #>> '{profile,kind}' = 'solo' AND (SELECT count(*) FROM ${managersOf('record')}) = 1` +
				` AND record::jsonb #>> '{managers,0}' IN (${marks(djs.length)}))`,
			djs
		);

	// An inactive DJ's profile is left out, and their solo project still gives way to it, so neither shows.
	const inactive = new Set(input.inactive);
	const shown = djs.filter((did) => !inactive.has(did));

	if (tiers.length > 0) {
		const forProjects = inFeeTiers('record', 'profile,fees', tiers, 'profile,fee');
		const forProfiles = inFeeTiers('p.record', 'performer,fees', tiers);

		project(forProjects.clause, forProjects.values);
		profile(forProfiles.clause, forProfiles.values);
	}

	const needles: string[] = [];

	for (const term of terms(text(input.q) ?? '')) {
		needles.push(` ${term}`);
		// Every word appears somewhere in the record's JSON (or a DJ's played genres), a superset of the word-prefix
		// match after. ILIKE under "C" ignores ASCII case only, as terms() lowers.
		const like = `%${term}%`;

		project('record COLLATE "C" ILIKE ?', [like]);
		profile(`(p.record COLLATE "C" ILIKE ? OR (d.record::jsonb ->> 'genres') COLLATE "C" ILIKE ?)`, [like, like]);
	}

	const near = point(input.latE6, input.lngE6);
	const radius = integer(input.radiusKm) ?? 50;

	if (near) {
		const forProjects = withinBox(near, radius, 'record', 'profile,location');
		const forProfiles = withinBox(near, radius, 'p.record', 'basics,location');

		project(forProjects.clause, forProjects.values);
		profile(forProfiles.clause, forProfiles.values);
	}

	const wanted = performerFilter(input);
	const sort = searchSort(input, needles, near);
	const order = sort === 'name' ? 'name' : 'recent';

	/** Each kind's results that pass every filter, in SQL's order by name or newest first. */
	function keep<View extends { uri: string; distanceM?: number }>(
		out: Kept<View>[],
		view: View,
		performer: Performer,
		at: string
	) {
		if (!wanted(performer)) return;

		// The bounding box kept only performers with both coordinates.
		const km = near && distanceKm(near, performer.location!.latE6!, performer.location!.lngE6!);

		const rank =
			km === undefined || km <= radius ? (needles.length === 0 ? 0 : relevance(performer, needles)) : undefined;

		if (rank === undefined) return;

		out.push({
			view: { ...view, distanceM: km === undefined ? undefined : meters(km) },
			km,
			rank,
			name: performer.name,
			at,
			uri: view.uri
		});
	}

	const fromProjects: Kept<ProjectView>[] = [];

	for (const row of await projects(
		root,
		projectWhere.join(''),
		projectArgs,
		order === 'name' ? PROJECTS_BY_NAME : undefined
	))
		keep(fromProjects, row, row.record.profile, row.record.createdAt);

	const fromProfiles: Kept<profileView>[] = [];

	for (const found of await listedProfiles(root, shown, profileWhere.join(''), profileArgs, order))
		keep(fromProfiles, found.view.profile, searched(found), found.listedAt);

	// Both lists are in order already, so merging them keeps it, and `i` records it for searchPage's ties.
	const items: Item<performerView>[] = [];
	let a = 0;
	let b = 0;

	while (a < fromProjects.length || b < fromProfiles.length) {
		const x = fromProjects.at(a);
		const y = fromProfiles.at(b);
		const takeProject = x !== undefined && (y === undefined || before(x, y, order));

		const item = takeProject
			? { ...fromProjects[a++], view: { project: x.view } }
			: { ...fromProfiles[b++], view: { profile: y?.view } };

		items.push({ view: item.view, km: item.km, rank: item.rank, i: items.length });
	}

	const { page, total, cursor } = searchPage(items, sort, input, needles);

	return { performers: page, total, cursor };
}
