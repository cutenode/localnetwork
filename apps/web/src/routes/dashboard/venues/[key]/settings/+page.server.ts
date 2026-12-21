import { error } from '@sveltejs/kit';
import { capabilitiesIn } from '#lib/capabilities.ts';
import { UserError } from '#lib/server/core.ts';
import { parseCardColors } from '#lib/server/forms/card-colors.ts';
import { act, requireFlag, requireViewer, text } from '#lib/server/http.ts';
import { blockSubject, blockViews } from '#lib/server/venue-blocks.ts';
import { clockMinutes, clockTime, NIGHT_ENDS_MAX } from '#lib/server/venue-time.ts';
import { BLOCK_KINDS, isOneOf, labelFor, VENUE_APPROVALS } from '#lib/taxonomy/options.ts';
import { VENUE_PLACE_FIELDS, type VenuePlaceField } from '#lib/venues.ts';
import type { Actions, PageServerLoad } from './$types';

/**
 * The venue, and what the viewer can change on it: its name, address, approval mode and when its nights end with
 * page.edit, its blocks with venue.block.
 */
async function settings(locals: App.Locals, url: URL, key: string) {
	const viewer = requireViewer(locals, url);

	requireFlag(locals, 'peopleSpaces');
	const { app } = locals;
	const venue = await app.venues.bySkey(key);

	if (!venue) error(404, 'Venue not found');
	const person = (await app.sharedSpaces.live(venue.space)).people.get(viewer.did);
	const held = person ? capabilitiesIn('venue', person.capabilities) : [];

	const can = {
		edit: viewer.isStaff || held.includes('page.edit'),
		block: viewer.isStaff || held.includes('venue.block')
	};

	if (!can.edit && !can.block) error(403, "Only the venue's owners can change its settings");

	return { viewer, venue, can };
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const { venue, can } = await settings(locals, url, params.key);

	return {
		venue: {
			name: venue.name,
			address: venue.address,
			approval: venue.approval,
			nightEnds: clockTime(venue.nightEnds),
			cardColors: venue.cardColors
		},
		can,
		blocks: can.block ? await blockViews(locals.app, await locals.app.venues.blocks(venue.space)) : []
	};
};

export const actions: Actions = {
	place: async ({ request, params, locals, url }) => {
		const { viewer, venue } = await settings(locals, url, params.key);
		const form = await request.formData();

		// SAFETY: one entry for each of the fields.
		const values = Object.fromEntries(
			VENUE_PLACE_FIELDS.map(({ name, max }) => [name, text(form, name, max)])
		) as Record<VenuePlaceField, string>;

		const { venueName, country, ...rest } = values;

		return act(async () => {
			if (!/^[a-z]{2}$/i.test(country)) throw new UserError('Enter the country as its two-letter code, like DE');

			const address = {
				country: country.toUpperCase(),
				...Object.fromEntries(Object.entries(rest).filter(([, value]) => value))
			};

			await locals.app.venues.edit(viewer, venue.space, { name: venueName, address });

			return { success: 'Saved.' };
		}, values);
	},

	approval: async ({ request, params, locals, url }) => {
		const { viewer, venue } = await settings(locals, url, params.key);
		const form = await request.formData();

		return act(async () => {
			const approval = text(form, 'approval', 16);

			if (!isOneOf(VENUE_APPROVALS, approval)) throw new UserError('Choose how events show');
			await locals.app.venues.setApproval(viewer, venue.space, approval);
			// Which of its events are listed changes with how events show, and their calendar copies with them.
			await locals.app.events.reconcileCalendarCopies(venue.space);

			return { success: `Saved: ${labelFor(VENUE_APPROVALS, approval)}.` };
		});
	},

	night: async ({ request, params, locals, url }) => {
		const { viewer, venue } = await settings(locals, url, params.key);
		const form = await request.formData();

		return act(async () => {
			const time = text(form, 'nightEnds', 8);
			const nightEnds = clockMinutes(time);

			if (nightEnds === null || nightEnds > NIGHT_ENDS_MAX) throw new UserError('Pick a time from 00:00 to 12:00');
			await locals.app.venues.setNightEnds(viewer, venue.space, nightEnds);
			// An event whose night is now over while still waiting for the venue leaves listings, and its calendar copy too.
			await locals.app.events.reconcileCalendarCopies(venue.space);

			return { success: `Saved: nights end at ${time}.` };
		});
	},

	card: async ({ request, params, locals, url }) => {
		const { viewer, venue } = await settings(locals, url, params.key);
		const form = await request.formData();

		return act(async () => {
			await locals.app.venues.setCardColors(viewer, venue.space, parseCardColors(form));

			return { success: 'Saved.' };
		});
	},

	block: async ({ request, params, locals, url }) => {
		const { viewer, venue } = await settings(locals, url, params.key);
		const form = await request.formData();
		const values = { kind: text(form, 'kind', 16), name: text(form, 'name', 300) };

		return act(async () => {
			if (!isOneOf(BLOCK_KINDS, values.kind)) throw new UserError('Choose who to block');
			await locals.app.venues.block(viewer, venue.space, await blockSubject(locals.app, values.kind, values.name));
			// A block keeps the venue from confirming an event, which can take it off the list, and its calendar copy.
			await locals.app.events.reconcileCalendarCopies(venue.space);

			return { success: 'Blocked.' };
		}, values);
	},

	unblock: async ({ request, params, locals, url }) => {
		const { viewer, venue } = await settings(locals, url, params.key);
		const form = await request.formData();

		return act(async () => {
			await locals.app.venues.unblock(viewer, venue.space, text(form, 'rkey', 32));
			await locals.app.events.reconcileCalendarCopies(venue.space);

			return { success: 'Block taken away.' };
		});
	}
};
