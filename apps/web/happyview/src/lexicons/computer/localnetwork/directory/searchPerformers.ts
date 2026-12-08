// Search performers: active published projects, and DJs whose profile has the performer section on and that the root
// lists (a computer.localnetwork.listing.profile keyed by their DID).
//
// Both are filtered and ranked the way searchProjects does projects. A DJ's profile counts as a solo act, and when its performer section names no genres, it's searched by
// the genres the DJ plays most, from their computer.localnetwork.dj.profile. A listed DJ who also manages a solo project
// alone shows once, as their profile.
import type { QueryCtx } from 'happyview:ctx';
import type { performerView, profileView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.searchPerformers';
import type { Record as ProfileRecord } from 'happyview:lexicons/computer.localnetwork.profile';
import type { performer as PerformerSection } from 'happyview:lexicons/computer.localnetwork.section.defs';
import { asciiLower, compareBytes } from '../../../../lib/checks';
import {
	integer,
	list,
	managersOf,
	marks,
	type ProjectView,
	projects,
	query,
	type SqlValue,
	text,
	unclaimed
} from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { isObject, isString } from '../../../../lib/records';
import { distanceKm, meters, point, withinBox } from '../../../../lib/geo';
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

const PROFILE = 'computer.localnetwork.profile';

const LISTING = 'computer.localnetwork.listing.profile';

const DJ_PROFILE = 'computer.localnetwork.dj.profile';

const NAME = `(p.record::jsonb #>> '{basics,name}')`;

/**
 * Listed DJs' profiles (aliased p) with the root's listing of each (l, keyed by the DJ's DID) and their DJ stats (d), up
 * to the IN list of the DJs' DIDs. Its placeholders are the root's DID and the listing, DJ stats and profile
 * collections. `played` is the DJ stats' genres as JSON.
 */
const PROFILES =
	`SELECT p.uri, p.cid, p.record, l.uri AS listing,` +
	` l.record::jsonb ->> 'createdAt' AS "listedAt",` +
	` CASE WHEN left((d.record::jsonb -> 'genres')::text, 1) = '[' THEN d.record::jsonb ->> 'genres' END AS played` +
	` FROM happyview_records AS p` +
	` JOIN happyview_records AS l ON l.did = ? AND l.collection = ? AND l.rkey = p.did` +
	` LEFT JOIN happyview_records AS d ON d.did = p.did AND d.collection = ? AND d.rkey = 'self'` +
	` WHERE p.collection = ? AND p.rkey = 'self' AND p.did IN (`;

const PROJECTS_BY_NAME =
	` ORDER BY lower((record::jsonb #>> '{profile,name}') COLLATE "C"),` +
	` (record::jsonb #>> '{profile,name}') COLLATE "C", uri COLLATE "C"`;

const PROFILES_BY_NAME = ` ORDER BY lower(${NAME} COLLATE "C"), ${NAME} COLLATE "C", p.uri COLLATE "C"`;

/** Newest listed first, as projects are newest published first. */
const PROFILES_RECENT = ` ORDER BY (l.record::jsonb ->> 'createdAt') COLLATE "C" DESC, p.uri COLLATE "C"`;

/** A result that passed every filter, with what merging the two kinds reads. */
type Kept<View> = Omit<Item<View>, 'i'> & { name: string; at: string; uri: string };

/**
 * The DIDs of the DJs listed: the root lists each by their DID as its key, and their profile has the performer section
 * on. Read first, so the queries after name the accounts they read.
 */
async function listedDjs(root: string): Promise<string[]> {
	const listings = await query<{ rkey: string }>(
		'SELECT rkey FROM happyview_records WHERE did = ? AND collection = ?',
		[root, LISTING]
	);

	if (listings.length === 0) return [];

	const rows = await query<{ did: string }>(
		`SELECT did FROM happyview_records WHERE did IN (${marks(listings.length)})` +
			` AND collection = ? AND rkey = 'self' AND left((record::jsonb -> 'performer')::text, 1) = '{'`,
		[...listings.map((row) => row.rkey), PROFILE]
	);

	return rows.map((row) => row.did);
}

/**
 * The genres a DJ's profile is searched by: its performer section's, else up to 12 the DJ plays most (`played`, the
 * shares in their DJ stats as JSON, which their record script keeps as written).
 */
function profileGenres(performer: PerformerSection, played: string | null): string[] {
	if (list(performer.genres).length > 0) return [...list(performer.genres)];

	// The SQL reads `played` only when it's a list.
	const shares: Json[] = played ? JSON.parse(played) : [];

	return shares.flatMap((share) => (isObject(share) && isString(share.name) ? [share.name] : [])).slice(0, 12);
}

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

	if (shown.length > 0) {
		const rows = await query<{
			uri: string;
			cid: string;
			record: string;
			listing: string;
			listedAt: string;
			played: string | null;
		}>(
			`${PROFILES}${marks(shown.length)})${profileWhere.join('')}${order === 'name' ? PROFILES_BY_NAME : PROFILES_RECENT}`,
			[root, LISTING, DJ_PROFILE, PROFILE, ...shown, ...profileArgs]
		);

		for (const row of rows) {
			const record: ProfileRecord = JSON.parse(row.record);
			const { basics } = record;
			// listedDjs read only profiles whose performer section is an object.
			const performer = record.performer!;
			const genres = profileGenres(performer, row.played);

			keep(
				fromProfiles,
				{ uri: row.uri, cid: row.cid, record, listing: row.listing, genres },
				{
					name: basics.name,
					tagline: performer.tagline,
					bio: basics.bio,
					lookingFor: performer.lookingFor,
					highlights: performer.highlights,
					genres,
					formats: performer.formats,
					setTypes: performer.setTypes,
					location: basics.location
				},
				row.listedAt
			);
		}
	}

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
