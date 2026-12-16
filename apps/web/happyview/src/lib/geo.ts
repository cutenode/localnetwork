// Distances from a searched place, and the SQL that narrows records to a box around it first.
import type { Condition, SqlValue } from './directory';

/** The mean Earth radius the app measures with too (src/lib/geo.ts). */
const EARTH_RADIUS_KM = 6371.0088;

/** A searched place in degrees, with its latitude's cosine for distanceKm. */
export type Point = { lat: number; lng: number; cos: number };

/** The searched place from E6 integer params, or undefined unless both are integers. */
export function point(latE6: number | undefined, lngE6: number | undefined): Point | undefined {
	if (!Number.isInteger(latE6) || !Number.isInteger(lngE6)) return undefined;

	const lat = Number(latE6) / 1e6;

	return { lat, lng: Number(lngE6) / 1e6, cos: Math.cos((lat * Math.PI) / 180) };
}

/**
 * Great-circle kilometres (haversine) from `from` to a record's latE6/lngE6. It runs once per result, so it takes the
 * record's integers as they are.
 */
export function distanceKm(from: Point, latE6: number, lngE6: number): number {
	const lat = latE6 / 1e6;
	const lng = lngE6 / 1e6;
	// Multiplied and divided in this order on purpose: another order changes some distances' last digit.
	const sinLat = Math.sin(((lat - from.lat) * Math.PI) / 180 / 2);
	const sinLng = Math.sin(((lng - from.lng) * Math.PI) / 180 / 2);
	const h = sinLat * sinLat + from.cos * Math.cos((lat * Math.PI) / 180) * (sinLng * sinLng);

	return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function meters(km: number): number {
	return Math.floor(km * 1000 + 0.5);
}

/** A lat/lng box around every point within `radiusKm` of `center`, for a cheap SQL prefilter before exact distances. */
function boundingBox(center: Point, radiusKm: number) {
	const latDelta = radiusKm / 111.32;
	const lngDelta = center.cos < 1e-6 ? 180 : Math.min(180, radiusKm / (111.32 * center.cos));

	return {
		minLat: Math.max(-90, center.lat - latDelta),
		maxLat: Math.min(90, center.lat + latDelta),
		minLng: center.lng - lngDelta,
		maxLng: center.lng + lngDelta
	};
}

/**
 * `column`'s JSON number at `path` (a Postgres path, like 'location,latE6'), or NULL when it's anything else. A JSON
 * value's type is told by the first character of its text, since HappyView's raw SQL may only call the functions on its
 * allowlist, and jsonb_typeof isn't one.
 */
export function jsonNumber(column: string, path: string): string {
	const value = `${column}::jsonb #> '{${path}}'`;

	return `(CASE WHEN strpos('-0123456789', left((${value})::text, 1)) > 0 THEN (${value})::numeric END)`;
}

/** A decimal degree as a JSON string, short enough that its E6 integer fits, with no ? either. */
const DEGREE = '^"-{0,1}[0-9]{1,3}([.][0-9]{1,15}){0,1}"$';

/**
 * `column`'s JSON string at `path` (a Postgres path, like 'geo,latitude'), a decimal degree as community.lexicon.location
 * .geo writes one, as an E6 integer, or NULL when it isn't one.
 */
export function degreeE6(column: string, path: string): string {
	const value = `${column}::jsonb #> '{${path}}'`;

	return `(CASE WHEN (${value})::text ~ '${DEGREE}' THEN round(((${value}) #>> '{}')::numeric * 1000000)::bigint END)`;
}

/**
 * An SQL condition keeping the E6 integers `latE6` and `lngE6` (SQL expressions, NULL when unknown) inside a bounding
 * box around `center`, and its placeholders' values. A box that crosses the antimeridian takes longitudes on both
 * sides.
 */
export function withinBox(center: Point, radiusKm: number, latE6: string, lngE6: string): Condition {
	const box = boundingBox(center, radiusKm);
	const clause = `${latE6} BETWEEN ? AND ?`;
	const values: SqlValue[] = [Math.floor(box.minLat * 1e6), Math.ceil(box.maxLat * 1e6)];

	if (box.maxLng - box.minLng >= 360) return { clause, values };

	const ranges =
		box.minLng < -180
			? [
					[box.minLng + 360, 180],
					[-180, box.maxLng]
				]
			: box.maxLng > 180
				? [
						[box.minLng, 180],
						[-180, box.maxLng - 360]
					]
				: [[box.minLng, box.maxLng]];

	for (const [min, max] of ranges) values.push(Math.floor(min * 1e6), Math.ceil(max * 1e6));

	return { clause: `${clause} AND (${ranges.map(() => `${lngE6} BETWEEN ? AND ?`).join(' OR ')})`, values };
}
