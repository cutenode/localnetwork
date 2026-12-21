import { error, redirect } from '@sveltejs/kit';
import { type Capability, capabilitiesIn } from '#lib/capabilities.ts';
import { unreadableParties, venueEvents } from '#lib/server/events-list.ts';
import { pageContext } from '#lib/server/edit-mode.ts';
import { cacheBriefly, requireFlag } from '#lib/server/http.ts';
import { venueMeta, withLoop } from '#lib/server/meta.ts';
import type { VenueView } from '#lib/server/services/venues.ts';
import { spacePagePath } from '#lib/space-paths.ts';
import { venueCredits } from '#lib/venues.ts';
import type { SpacePerson, Viewer } from '#lib/types.ts';
import type { PageServerLoad } from './$types';

/**
 * The venue's dashboard pages the viewer can use: its events waiting for it with venue.approve, its settings with
 * page.edit or venue.block (staff can use both), and otherwise claiming it.
 */
function dashboardLinks(venue: VenueView, viewer: Viewer, person: SpacePerson | undefined, held: Capability[]) {
	const base = `/dashboard/venues/${venue.skey}`;
	const can = (capability: Capability) => viewer.isStaff || held.includes(capability);

	return [
		...(can('venue.approve') ? [{ label: 'Events to confirm', href: `${base}/events` }] : []),
		...(can('page.edit') || can('venue.block') ? [{ label: 'Settings', href: `${base}/settings` }] : []),
		...(person || viewer.isStaff ? [] : [{ label: 'Claim this venue', href: `${base}/claim` }])
	];
}

/**
 * `/venue/<key>/<name>`: a venue's page, behind `spacePages`. The key finds it and the name is only there to read (ADR
 * 0016), so any other name, or none, is sent on to the current one. It shows where the venue is, crediting the datasets
 * that came from, and the events listed there, but not its owners, who can't choose to show yet (LOC-510). A party whose
 * space can't be read right now is left out, and noted in `unreadable`.
 */
export const load: PageServerLoad = async (event) => {
	const { locals, params, url } = event;

	requireFlag(locals, 'spacePages');
	const { app, viewer, flags } = locals;
	const venue = await app.venues.bySkey(params.key);

	if (!venue) error(404, 'Not found');
	const path = spacePagePath('venue', venue.skey, venue.name);

	if (url.pathname !== path) redirect(308, `${path}${url.search}`);
	const unreadable = new Set<string>();
	const events = await venueEvents(app, venue.space, unreadable);
	const { name, address } = venue;

	const person = viewer
		? (await app.sharedSpaces.people(venue.space, viewer)).find((someone) => someone.did === viewer.did)
		: undefined;

	const held = capabilitiesIn('venue', person?.capabilities ?? []);
	const { can } = pageContext(locals, 'venue', venue.space, held);

	// Its people and staff change what it shows from the dashboard, and come back to see it.
	cacheBriefly(event, 60, can ?? []);

	return {
		venue: { name, address, geo: venue.geo ?? null },
		credits: venueCredits(venue.sources),
		events,
		unreadable: await unreadableParties(app, unreadable),
		dashboard: flags.peopleSpaces && viewer ? dashboardLinks(venue, viewer, person, held) : [],
		meta: await withLoop(locals, venueMeta(app.config.publicUrl, venue, events, path))
	};
};
