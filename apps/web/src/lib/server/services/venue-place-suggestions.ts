import { type OsmElement, osmShort, parseOsmElement } from '#lib/osm.ts';
import type { VenueRecord, Viewer } from '#lib/types.ts';
import type { VenuePlaces } from '#lib/venues.ts';
import { type Core, ForbiddenError, NotFoundError, UserError } from '../core';
import { nowIso } from '../db';
import type { OsmPlaces } from '../osm-places';
import type { VenueService } from './venues';

/** A venue to search for: its name, near its coordinates. */
type Unplaced = { space: string; name: string; near: { latE6: number; lngE6: number } };

const staffOnly = (actor: Viewer) => {
	if (!actor.isStaff) throw new ForbiddenError("Only staff can set venues' places");
};

/**
 * Staff's backfill of OpenStreetMap places for venues added before the picker offered them. A search suggests places
 * for each venue with none, and nothing changes on a venue until staff confirm one of them. Suggestions are kept by
 * venue and element, so a search run again adds nothing twice, and a dismissed one stays dismissed.
 */
export class VenuePlaceSuggestions {
	#searching = false;

	constructor(
		private readonly core: Core,
		private readonly venues: Pick<VenueService, 'notVenues' | 'setPlace'>,
		private readonly places: Pick<OsmPlaces, 'search'>
	) {}

	/** Venues with open suggestions, by name, each with its places in the order they were found. Staff only. */
	async list(actor: Viewer): Promise<VenuePlaces[]> {
		staffOnly(actor);

		const rows = await this.core.db
			.selectFrom('venuePlaceSuggestion as suggestion')
			.innerJoin('venue', 'venue.spaceUri', 'suggestion.spaceUri')
			.select([
				'venue.spaceUri',
				'venue.name as venueName',
				'venue.locality as venueLocality',
				'venue.country as venueCountry',
				'suggestion.osmType',
				'suggestion.osmId',
				'suggestion.name',
				'suggestion.street',
				'suggestion.locality',
				'suggestion.country'
			])
			.where('suggestion.status', '=', 'open')
			.orderBy('venue.name')
			.orderBy('venue.spaceUri')
			.orderBy('suggestion.createdAt')
			.orderBy('suggestion.osmId')
			.execute();

		const bySpace = new Map<string, VenuePlaces>();

		for (const row of rows) {
			const venue = bySpace.get(row.spaceUri) ?? {
				space: row.spaceUri,
				name: row.venueName,
				...(row.venueLocality && { locality: row.venueLocality }),
				country: row.venueCountry,
				places: []
			};

			venue.places.push({
				// SAFETY: find only stores the element types an OsmElement has.
				osm: osmShort({ elementType: row.osmType as OsmElement['elementType'], elementId: row.osmId }),
				name: row.name,
				...(row.street && { street: row.street }),
				...(row.locality && { locality: row.locality }),
				country: row.country
			});
			bySpace.set(row.spaceUri, venue);
		}

		return [...bySpace.values()];
	}

	/**
	 * Starts searching OpenStreetMap for the venues with coordinates, no place and no open suggestion, by each one's name
	 * near it, one at a time within the app's share of Photon. Staff only, and one search at a time. Gives how many
	 * venues it's searching, and `done`, which settles with how many places it suggested.
	 */
	async find(actor: Viewer): Promise<{ venues: number; done: Promise<number> }> {
		staffOnly(actor);

		if (this.#searching) throw new UserError('Still searching. Reload in a minute.', 409);
		this.#searching = true;
		const unplaced = this.unplaced();

		const done = unplaced
			.then((venues) => this.search(venues))
			.finally(() => {
				this.#searching = false;
			});

		// It runs on after the request that started it, so a failure is logged here.
		done.catch((error) => this.core.logger.error('venue place search stopped', { err: error }));

		return { venues: (await unplaced).length, done };
	}

	/** Confirms one of the venue's suggestions: the venue takes the place, and its other suggestions go. Staff only. */
	async confirm(actor: Viewer, space: string, element: OsmElement): Promise<void> {
		staffOnly(actor);

		const open = await this.core.db
			.selectFrom('venuePlaceSuggestion')
			.select('osmId')
			.where('spaceUri', '=', space)
			.where('osmType', '=', element.elementType)
			.where('osmId', '=', element.elementId)
			.where('status', '=', 'open')
			.executeTakeFirst();

		if (!open) throw new NotFoundError('That suggestion is gone');
		await this.venues.setPlace(actor, space, element);

		// The venue's other suggestions, and the place's for other venues, since it's taken now.
		await this.core.db
			.deleteFrom('venuePlaceSuggestion')
			.where((eb) =>
				eb.or([
					eb('spaceUri', '=', space),
					eb.and([eb('osmType', '=', element.elementType), eb('osmId', '=', element.elementId)])
				])
			)
			.execute();
		this.core.logger.info('confirmed a venue place', { space, osm: osmShort(element) });
	}

	/** Dismisses one of the venue's suggestions, so no search suggests it again. Staff only. */
	async dismiss(actor: Viewer, space: string, element: OsmElement): Promise<void> {
		staffOnly(actor);

		const { numUpdatedRows } = await this.core.db
			.updateTable('venuePlaceSuggestion')
			.set({ status: 'dismissed' })
			.where('spaceUri', '=', space)
			.where('osmType', '=', element.elementType)
			.where('osmId', '=', element.elementId)
			.where('status', '=', 'open')
			.executeTakeFirst();

		if (numUpdatedRows === 0n) throw new NotFoundError('That suggestion is gone');
	}

	private async unplaced(): Promise<Unplaced[]> {
		const rows = await this.core.db
			.selectFrom('venue')
			.select(['spaceUri', 'name', 'record'])
			.where('osmId', 'is', null)
			.where((eb) =>
				eb.not(
					eb.exists(
						eb
							.selectFrom('venuePlaceSuggestion')
							.select('osmId')
							.whereRef('venuePlaceSuggestion.spaceUri', '=', 'venue.spaceUri')
							.where('status', '=', 'open')
					)
				)
			)
			.orderBy('name')
			.execute();

		return rows.flatMap(({ spaceUri, name, record }) => {
			// SAFETY: indexVenue is the only writer of the venue table, and stores a record valid by the venue lexicon.
			const { geo } = JSON.parse(record) as VenueRecord;

			if (!geo) return [];
			const near = { latE6: Math.round(Number(geo.latitude) * 1e6), lngE6: Math.round(Number(geo.longitude) * 1e6) };

			return [{ space: spaceUri, name, near }];
		});
	}

	private async search(venues: Unplaced[]): Promise<number> {
		let added = 0;

		for (const venue of venues) {
			const found = (await this.places.search(venue.name, venue.near, { wait: true })).map((place) => ({
				place,
				// SAFETY: OsmPlaces writes each place's `osm` from an element it parsed.
				element: parseOsmElement(place.osm)!
			}));

			const free = new Set((await this.venues.notVenues(found.map(({ element }) => element))).map(osmShort));
			const createdAt = nowIso();

			const rows = found
				.filter(({ place }) => free.has(place.osm))
				.map(({ place, element }) => ({
					spaceUri: venue.space,
					osmType: element.elementType,
					osmId: element.elementId,
					name: place.name,
					street: place.street ?? null,
					locality: place.locality ?? null,
					country: place.country,
					status: 'open' as const,
					createdAt
				}));

			if (rows.length === 0) continue;

			const inserted = await this.core.db
				.insertInto('venuePlaceSuggestion')
				.values(rows)
				.onConflict((oc) => oc.doNothing())
				.returning('osmId')
				.execute();

			added += inserted.length;
		}

		this.core.logger.info('searched for venue places', { venues: venues.length, added });

		return added;
	}
}
