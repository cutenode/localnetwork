// Search performers: DJs whose profile has the performer section on and that the root lists (lib/performers.ts).
//
// SQL narrows them by what it can (country, fee tiers, search words, a bounding box), then the script filters by
// genres, formats and set types, measures exact distances and ranks. A DJ's profile is searched by the genres the DJ
// plays most when its performer section names none.
import type { QueryCtx } from 'happyview:ctx';
import type { performerView } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.searchPerformers';
import { type Condition, integer, listedDjs, text } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { distanceKm, jsonNumber, meters, point, withinBox } from '../../../../lib/geo';
import { type Listed, listedProfiles, searched, withDistance } from '../../../../lib/performers';
import {
	inFeeTiers,
	type Item,
	performerFilter,
	relevance,
	searchPage,
	searchSort,
	terms
} from '../../../../lib/search';

/** The kind that stands for a DJ under their own name. */
const SOLO = 'solo';

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	// SQL over the profile aliased p and its DJ stats aliased d.
	const conditions: Condition[] = [];
	const country = text(input.country);

	if (country)
		conditions.push({
			clause: `upper((p.record::jsonb #>> '{basics,location,country}') COLLATE "C") = upper((?::text) COLLATE "C")`,
			values: [country]
		});

	const tiers = input.feeTiers ?? [];

	if (tiers.length > 0) conditions.push(inFeeTiers('p.record', 'performer,fees', tiers));

	const needles: string[] = [];

	for (const term of terms(text(input.q) ?? '')) {
		needles.push(` ${term}`);
		// Every word appears somewhere in the record's JSON (or a DJ's played genres), a superset of the word-prefix
		// match after. ILIKE under "C" ignores ASCII case only, as terms() lowers.
		const like = `%${term}%`;

		conditions.push({
			clause: `(p.record COLLATE "C" ILIKE ? OR (d.record::jsonb ->> 'genres') COLLATE "C" ILIKE ?)`,
			values: [like, like]
		});
	}

	const near = point(input.latE6, input.lngE6);
	const radius = integer(input.radiusKm) ?? 50;

	if (near)
		conditions.push(
			withinBox(
				near,
				radius,
				jsonNumber('p.record', 'basics,location,latE6'),
				jsonNumber('p.record', 'basics,location,lngE6')
			)
		);

	const wanted = performerFilter(input);
	const sort = searchSort(input, needles, near);
	const order = sort === 'name' ? 'name' : 'recent';
	const kinds = input.kinds ?? [];
	const withDjs = kinds.length === 0 || kinds.includes(SOLO);
	// An inactive DJ's profile is left out.
	const djs = withDjs ? await listedDjs(root, input.inactive) : [];

	const found = await listedProfiles(
		root,
		djs,
		conditions.map((condition) => ` AND ${condition.clause}`).join(''),
		conditions.flatMap((condition) => condition.values),
		order
	);

	// The list is in order, and `i` records it for searchPage's ties.
	const items: Item<performerView>[] = [];

	for (const performer of found) {
		const item = itemOf(performer);

		if (item) items.push({ ...item, i: items.length });
	}

	const { page, total, cursor } = searchPage(items, sort, input, needles);

	return { performers: page, total, cursor };

	/** A performer that passed every filter, with its distance and relevance, or undefined. */
	function itemOf(performer: Listed): Omit<Item<performerView>, 'i'> | undefined {
		const fields = searched(performer);

		if (!wanted(fields)) return undefined;

		// The bounding box kept only performers with both coordinates.
		const km = near && distanceKm(near, fields.location!.latE6!, fields.location!.lngE6!);

		const rank = km === undefined || km <= radius ? (needles.length === 0 ? 0 : relevance(fields, needles)) : undefined;

		if (rank === undefined) return undefined;

		return { view: withDistance(performer, km === undefined ? undefined : meters(km)), km, rank };
	}
}
