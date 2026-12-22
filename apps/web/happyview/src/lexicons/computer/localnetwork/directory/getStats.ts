// How many DJs the directory lists, and their genres and cities, most common first. A DJ's genres are the ones they're
// searched by.
import type { QueryCtx } from 'happyview:ctx';
import type { facet, place } from 'happyview:lexicons/computer.localnetwork.directory.defs';
import type { Output, Params } from 'happyview:lexicons/computer.localnetwork.directory.getStats';
import { asciiUpper, compareBytes } from '../../../../lib/checks';
import { listedDjs } from '../../../../lib/directory';
import { rootDid } from '../../../../lib/env';
import { listedProfiles } from '../../../../lib/performers';
import { address } from '../../../../lib/places';

/** Most common first, then by name in any case and script, then byte by byte. */
const byCount =
	<T extends { count: number }>(name: (item: T) => string) =>
	(a: T, b: T) =>
		b.count - a.count || compareBytes(name(a).toLowerCase(), name(b).toLowerCase()) || compareBytes(name(a), name(b));

export default async function handle(input: Params, ctx: QueryCtx): Promise<Output> {
	const root = rootDid(ctx.env);
	const djs = await listedProfiles(root, await listedDjs(root, input.inactive));
	const genres = new Map<string, number>();
	const cities = new Map<string, place>();

	for (const performer of djs) {
		for (const genre of new Set(performer.genres)) genres.set(genre, (genres.get(genre) ?? 0) + 1);
		// SAFETY: a record is JSON.
		const { locality: city, country } = address(performer.basics.location as Json | undefined) ?? {};

		if (!city || !country) continue;
		// Cities are told apart as written, and countries ASCII case aside, as getCharts does. Raising other letters could
		// take a country past its lexicon's 10 bytes ("ŉ" becomes "ʼN").
		const at = { city, country: asciiUpper(country) };
		const key = `${at.city}|${at.country}`;

		cities.set(key, { ...at, count: (cities.get(key)?.count ?? 0) + 1 });
	}

	return {
		total: djs.length,
		djs: djs.length,
		cityCount: cities.size,
		genres: [...genres].map(([value, count]): facet => ({ value, count })).sort(byCount((item) => item.value)),
		cities: [...cities.values()].sort(
			(a, b) => byCount<place>((item) => item.city)(a, b) || compareBytes(a.country, b.country)
		)
	};
}
