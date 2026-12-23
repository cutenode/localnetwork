import { TID } from '@atproto/common-web';
import { error, fail, redirect } from '@sveltejs/kit';
import type { Capability } from '#lib/capabilities.ts';
import type { PageStatus } from '#lib/components/edit/types.ts';
import { type EventPageView, type LineupEntry, RSVP_ANSWERS } from '#lib/events.ts';
import { accountLabel, profileHref } from '#lib/format.ts';
import { CALENDAR_EVENT, COLLECTION } from '#lib/nsid.ts';
import { venueClock } from '#lib/shows.ts';
import { eventImagePath, eventPagePath, spacePagePath, unclaimedDjPath } from '#lib/space-paths.ts';
import type { EventCredit, Viewer } from '#lib/types.ts';
import { parseSpaceUri, publicRecordUri, spaceRecordUri } from './atproto/spaces';
import { openEditor, pageContext, savePage } from './edit-mode';
import { eventValues, parseEventForm, readEventForm, zoneChoice } from './forms/event';
import { unlessOffline } from './happyview/offline';
import { act, cacheBriefly, keptSearch, requireViewer, text } from './http';
import { eventMeta, listed } from './meta';
import { eventRecords } from './meta-records';
import type { FoundParty } from './party-page';
import { parsePerformerUri } from './performer-uri';
import { calendarCopy, type EventView, venueZone, ZoneChangeError } from './services/events';
import { takesRsvps } from './services/rsvps';
import { venueOption } from './services/venues';
import { musicEvent } from './structured-data';

type Locals = App.Locals;

/** The query a private event's link carries its token in. */
export const LINK_TOKEN = 't';

/**
 * Every IANA time zone a draft without a venue can keep its times on, UTC first, for its editor's list. The server
 * sends it, so the list the page hydrates with is the one it was drawn with.
 */
export const TIME_ZONES = ['UTC', ...Intl.supportedValuesOf('timeZone').filter((zone) => zone !== 'UTC')];

/**
 * The party's event that `rest` (what follows the party's key) starts with: any of them for its people and staff, and
 * for anyone else only as its link opens it (ADR 0015), or else not found. Null when `rest` names none of the party's
 * events, so it's the party's own name.
 */
export async function findEvent(
	locals: Locals,
	{ party, inside }: FoundParty,
	rest: string,
	token: string | null
): Promise<EventView | null> {
	const { events, core } = locals.app;
	const rkey = rest.split('/')[0];

	// An event's key is a TID, so the party's own name never sends a read to its space.
	if (!TID.is(rkey)) return null;
	const uri = spaceRecordUri(party.space, core.rootDid, COLLECTION.event, rkey);
	const event = await events.get(uri);

	if (!event || inside) return event;

	return (await events.open(uri, token)) ?? error(404, 'Not found');
}

/** On an event, editing its page is managing the party's events, whatever the party's own page.edit says. */
const eventCan = (can: Capability[]): Capability[] => [
	...can.filter((capability) => capability !== 'page.edit'),
	...(can.includes('events.manage') ? (['page.edit'] as const) : [])
];

/**
 * Someone on the lineup by what names them: a DJ by their handle and profile (no link once their account isn't active,
 * since its profile only says so), an act by its name and page link, and a DJ not on the site yet by their name and
 * page. An unclaimed DJ someone has claimed reads as the DJ who claimed it, so the next save names their profile.
 */
async function lineupEntry(app: Locals['app'], credit: EventCredit): Promise<LineupEntry> {
	const named = parsePerformerUri(app.core.rootDid, credit.performer);
	const ref = named && (await app.unclaimedDjs.credited(named));

	const times = {
		start: credit.startsAt && venueClock(credit.startsAt),
		end: credit.endsAt && venueClock(credit.endsAt)
	};

	if (ref?.kind === 'dj') {
		const [account, status] = await Promise.all([app.accounts.view(ref.did), app.core.accountStatuses.status(ref.did)]);
		const href = status === 'active' ? profileHref(account) : null;

		return { name: accountLabel(account), href, value: account.handle ?? account.did, ...times };
	}

	const unclaimed = ref?.kind === 'unclaimed' ? await app.unclaimedDjs.byRkey(ref.rkey) : null;

	if (unclaimed) {
		const path = unclaimedDjPath(unclaimed.rkey, unclaimed.name);

		return { name: unclaimed.name, href: path, value: path, ...times };
	}

	const listedAct = ref?.kind === 'act' ? await app.performerRegistry.byKey(ref.skey) : null;

	if (listedAct?.kind === 'act') {
		const { name } = listedAct.act.basics;

		return { name, href: null, value: spacePagePath('act', listedAct.skey, name), ...times };
	}

	// Whoever it named has left the site, and the event's service won't save them again, so their row is empty.
	return { name: 'Someone no longer here', href: null, value: '', ...times };
}

/**
 * The event as its page (and its card) draws it, without its link token. Its pictures are served through it, with
 * `token`, the one the page was opened with, so a private event's stay behind its link.
 */
export async function eventView(
	app: Locals['app'],
	{ space, rkey, record, venue, standing, neverConfirmed }: EventView,
	token: string | null
): Promise<EventPageView> {
	const { name, description, startsAt, endsAt, tickets, status, cardColors } = record;
	// SAFETY: events are only read from a party space under the root.
	const party = parseSpaceUri(space)!.skey;

	return {
		name,
		description,
		startsAt,
		endsAt,
		tickets,
		status,
		cardColors,
		rkey,
		audience: record.audience === 'public' ? 'public' : 'private',
		venue: venue && venueOption(venue),
		timeZone: (venue ? venueZone(venue) : record.timeZone) ?? null,
		confirmed: standing.confirmed,
		neverConfirmed,
		lineup: await Promise.all((record.lineup ?? []).map((credit) => lineupEntry(app, credit))),
		media: (record.media ?? []).map(({ content, role, alt, aspect_ratio }) => ({
			cid: content.ref.$link,
			src: eventImagePath(party, rkey, content.ref.$link, token),
			role,
			alt: alt ?? '',
			...aspect_ratio
		}))
	};
}

/**
 * `/party/<key>/<event>/<name>`: the event's page, built in place like its party's. The name part is only there to
 * read, so any other is sent on to the current one, keeping the query (and so a private event's link token). The
 * party's people get the edit bar, those with events.manage its Edit and, for a private event, its whole link to share.
 * While it takes answers (takesRsvps), everyone gets its Going and Interested counts, and the viewer their own answer,
 * read before the page draws so its buttons work without scripts; while the directory is down there are none. A listed
 * event's head names its calendar copy and its party's people as at-tags and describes it as structured data (listed);
 * any other has neither.
 */
export async function eventPage(
	event: { locals: Locals; url: URL; setHeaders(headers: Record<string, string>): void },
	{ party, people, can }: FoundParty,
	shown: EventView
) {
	const { locals, url } = event;
	const { record } = shown;
	const path = eventPagePath(party.skey, shown.rkey, record.name);

	if (url.pathname !== path) redirect(308, `${path}${keptSearch(url)}`);
	const isPrivate = record.audience !== 'public';
	const context = pageContext(locals, 'event', shown.uri, eventCan(can));
	const status: PageStatus = !record.publishedAt ? 'draft' : isPrivate ? 'private' : 'listed';

	// A private event's page answers to its token, and a signed-in viewer's has their own answer on it, so nothing keeps a
	// copy that would outlast a reset or their next answer.
	if (isPrivate || locals.viewer) event.setHeaders({ 'cache-control': 'no-store', vary: 'Cookie' });
	else cacheBriefly(event, 60, context.can ?? []);

	const view = await eventView(locals.app, shown, url.searchParams.get(LINK_TOKEN));
	const isListed = !isPrivate && !!record.publishedAt && !shown.neverConfirmed;
	const { config, core } = locals.app;
	const partyHref = spacePagePath('party', party.skey, party.basics.name);

	const meta = await listed(locals, eventMeta(config.publicUrl, party, view, { path, isListed }), {
		records: () =>
			eventRecords(
				calendarCopy(shown, config.publicUrl) ? publicRecordUri(core.rootDid, CALENDAR_EVENT, shown.rkey) : undefined,
				people
			),
		jsonLd: musicEvent({ event: view, venue: shown.venue, party: { name: party.basics.name, href: partyHref } })
	});

	const editing = await openEditor(locals, url, context, record.name);

	return {
		...context,
		editing,
		timeZones: editing ? TIME_ZONES : [],
		version: shown.cid,
		status,
		event: view,
		party: {
			name: party.basics.name,
			href: partyHref,
			// The lineup editor adds DJs who aren't on the site for the party.
			...(editing && { space: party.space })
		},
		// Only a private event has a token, and only those who manage it are handed it.
		link:
			context.can?.includes('events.manage') && record.linkToken
				? `${meta.url}?${LINK_TOKEN}=${record.linkToken}`
				: null,
		rsvp: takesRsvps(shown)
			? await unlessOffline(locals.log, () => locals.app.rsvps.state(shown, locals.viewer?.did))
			: null,
		meta
	};
}

/** Says the signed-in viewer is going to the event, interested in it, or neither (any other answer). */
export async function answerEvent(event: ActionEvent, shown: EventView) {
	const viewer = requireViewer(event.locals, event.url);
	const answer = text(await event.request.formData(), 'answer', 20);

	// The answer goes back with a refusal, so the page tells it from a save's.
	return act(
		() => event.locals.app.rsvps.answer(viewer, shown, RSVP_ANSWERS.find((known) => known === answer) ?? null),
		{ answer }
	);
}

type ActionEvent = { locals: Locals; request: Request; url: URL };

/** The event page's one save, over the version its form opened on. A draft is published by the save that asks. */
export async function saveEvent(event: ActionEvent, shown: EventView) {
	const { locals, request, url } = event;
	const viewer = requireViewer(locals, url);
	const form = await readEventForm(request, locals.log);

	if (!(form instanceof FormData)) return form;
	let asked: ZoneChangeError | undefined;

	const result = await savePage(
		event,
		form,
		async (version) => {
			try {
				await locals.app.events.update(viewer, shown.uri, {
					...(await parseEventForm(locals.app, form)),
					swap: version
				});
			} catch (cause) {
				if (cause instanceof ZoneChangeError) asked = cause;
				throw cause;
			}
		},
		async () => {
			// SAFETY: a stale save read the event's record before refusing, and indexed every save before it.
			const latest = (await locals.app.events.get(shown.uri))!;

			return { version: latest.cid, values: eventValues(latest.record) };
		}
	);

	if (!asked) return result;
	locals.log.info('an event save asked how its times move to another clock', { uri: shown.uri, to: asked.to });

	// The times would move onto another clock, so the editor picks how: each choice saves again with zoneChange.
	const choice = zoneChoice(asked, !!form.get('venue'));

	// Its field is the choice, so the editor puts focus on the first way to answer it.
	return fail(400, { ...result.data, error: 'Pick which times to keep', field: { name: choice.name, row: 0 }, choice });
}

/** One of the event's own actions outside edit mode (cancelling it, resetting its link), for its people. */
export async function changeEvent(event: ActionEvent, change: (viewer: Viewer, form: FormData) => Promise<void>) {
	const viewer = requireViewer(event.locals, event.url);
	const form = await event.request.formData();

	return act(() => change(viewer, form));
}
