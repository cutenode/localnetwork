import { error, redirect } from '@sveltejs/kit';
import { bookingValues, showFormDefaults } from '#lib/shows.ts';
import { rkeyOf } from '#lib/server/atproto/spaces.ts';
import { parseAnnouncement, parseEdit } from '#lib/server/forms/announce.ts';
import { act, requireViewer, stringValues, text } from '#lib/server/http.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import type { PerformerLink, Viewer } from '#lib/types.ts';
import type { Actions, PageServerLoad } from './$types';

/** The confirmed booking `skey` the viewer is in, with the show it's for, or null. */
async function confirmedBooking(locals: App.Locals, viewer: Viewer, skey: string) {
	const space = await locals.app.bookings.bySkey(skey);
	const booking = space ? await locals.app.bookings.thread(viewer, space).catch(() => null) : null;

	if (booking?.thread.status !== 'confirmed' || !booking.thread.performer) return null;
	const show = booking.events.find((event) => event.kind === 'inquiry' && event.show)?.show;

	if (!show) return null;
	const point = show.location ? await locals.app.points.pointOf(show.location) : null;

	return { performer: booking.thread.performer, values: bookingValues(show, point) };
}

/**
 * Whose show it is: the performer `?performer=` names, or the viewer as a DJ. ShowService checks the viewer can
 * announce for them on every save.
 */
async function performerOf(locals: App.Locals, viewer: Viewer, url: URL): Promise<PerformerLink> {
	const uri = url.searchParams.get('performer') ?? performerUri(locals.app.rootDid, { kind: 'dj', did: viewer.did });
	const performer = await locals.app.performerRegistry.link(uri);

	if (!performer) error(404, 'Performer not found');

	return performer;
}

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const viewer = requireViewer(locals, url);
	const isNew = params.rkey === 'new';
	const skey = url.searchParams.get('booking');
	const booked = isNew && skey ? await confirmedBooking(locals, viewer, skey) : null;
	const performer = booked?.performer ?? (await performerOf(locals, viewer, url));

	const values = isNew
		? (booked?.values ?? showFormDefaults)
		: await locals.app.shows.values(viewer, performer.uri, params.rkey);

	if (!values) error(404, 'Show not found');

	const saved = url.searchParams.get('saved');

	return {
		isNew,
		values,
		performer,
		// The booking it's announced from, which the form sends back so the save can note the show there.
		booking: booked ? skey : null,
		geocoder: locals.app.geocoder.enabled,
		saved: saved === 'announced' || saved === 'updated' ? saved : null
	};
};

export const actions: Actions = {
	save: async ({ params, locals, url, request }) => {
		const viewer = requireViewer(locals, url);
		const form = await request.formData();
		const booking = params.rkey === 'new' ? text(form, 'booking', 100) : '';
		const booked = booking ? await confirmedBooking(locals, viewer, booking) : null;
		const performer = booked?.performer ?? (await performerOf(locals, viewer, url));

		const result = await act(
			async () => {
				const isNew = params.rkey === 'new';

				const { uri } = await locals.app.shows.save(
					viewer,
					performer.uri,
					parseAnnouncement(form),
					isNew ? undefined : parseEdit(form, params.rkey)
				);

				// The show is public by now, so a note that fails is only logged: an error here would have it announced twice.
				if (booked)
					await locals.app.bookings
						.announced({ actor: viewer, skey: booking, performerUri: performer.uri, show: uri })
						.catch((cause: unknown) => {
							locals.log.warn('could not note an announced show in its booking', { err: cause, booking });
						});

				return { saved: isNew ? 'announced' : 'updated', rkey: rkeyOf(uri) };
			},
			{ ...stringValues(form), cancelled: form.get('cancelled') === 'on' }
		);

		if ('saved' in result) redirect(303, `/dashboard/shows/${result.rkey}?saved=${result.saved}`);

		return result;
	},
	delete: async ({ params, locals, url }) => {
		const viewer = requireViewer(locals, url);
		const performer = await performerOf(locals, viewer, url);

		const result = await act(async () => {
			await locals.app.shows.remove(viewer, performer.uri, params.rkey);

			return { deleted: true };
		});

		if ('deleted' in result) redirect(303, `${performer.href}#shows`);

		return result;
	}
};
