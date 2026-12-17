/** An OpenStreetMap element: the key a venue picked from OSM goes by. */
export type OsmElement = { elementType: OsmType; elementId: number };

export type OsmType = 'node' | 'way' | 'relation';

const TYPES: OsmType[] = ['node', 'way', 'relation'];

/**
 * The element `text` names, in any of the spellings in use: `N123`, `node/123`, `osm:node:123`, or an
 * openstreetmap.org link. Null for anything else, so every spelling is stored as one type and id.
 */
export function parseOsmElement(text: string): OsmElement | null {
	const match = /^(?:https?:\/\/(?:www\.)?openstreetmap\.org\/|osm:)?(node|way|relation|[nwr])[/:]?(\d+)\/?$/i.exec(
		text.trim()
	);

	const letter = match?.[1][0].toLowerCase();
	const type = TYPES.find((name) => name[0] === letter);
	const id = Number(match?.[2]);

	return type && Number.isSafeInteger(id) && id > 0 ? { elementType: type, elementId: id } : null;
}

/** The short form Nominatim's lookup takes and the picker sends, like `N123`. */
export const osmShort = ({ elementType, elementId }: OsmElement) => `${elementType[0].toUpperCase()}${elementId}`;

/** The element's page on openstreetmap.org, where staff can check it's the place they think. */
export const osmUrl = ({ elementType, elementId }: OsmElement) =>
	`https://www.openstreetmap.org/${elementType}/${elementId}`;

/**
 * The OSM tags a nightlife place can have, as Photon's `osm_tag` filter writes them. The picker only offers places
 * with one of these. LOC-1228 turns this into the category list, one entry per category.
 */
export const NIGHTLIFE_TAGS = [
	'amenity:nightclub',
	'amenity:bar',
	'amenity:pub',
	'amenity:music_venue',
	'amenity:events_venue',
	'amenity:arts_centre',
	'tourism:gallery',
	'shop:music',
	'leisure:park',
	'leisure:festival_grounds'
] as const;
