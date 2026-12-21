import { bookingGroup, isBookedSide } from '#lib/bookings.page-only.ts';
import { formatDate, nightLabel, pluralize, requestTitle, timeAgo, accountLabel } from '#lib/format.ts';
import type { NeedsRow, NightRow } from '#lib/home.ts';
import { requestHref } from '#lib/requests.ts';
import type {
	BookingThreadView,
	PerformerLink,
	PerformerTeam,
	PlannerShowView,
	RequestView,
	Viewer
} from '#lib/types.ts';
import { unlessOffline } from './happyview/offline';
import type { Logger } from './logger';
import { loadPlanner, type PlannerApp } from './planner-page';
import type { BookingService } from './services/bookings';
import type { EpkService } from './services/epk';
import type { PlannerService } from './services/planner';
import type { RequestService } from './services/requests';
import type { Plan } from './services/rsvps';
import type { ShowService } from './services/shows';

type Log = Pick<Logger, 'warn'>;

/** How many of the performers an account acts for Overview asks the directory about, so no page waits on dozens. */
const PERFORMERS_READ = 10;

const DAY_MS = 86_400_000;

/** How long a load holds the first paint for a slower source, so a healthy one renders with no placeholders at all. */
const SOON_MS = 150;

/**
 * `work` as a load should return it: its result if that's ready within `ms` ({@link SOON_MS} unless given), else the
 * promise itself to stream. A failure streams too, for the page to show where the result would have gone.
 */
export const soon = async <T>(work: Promise<T>, ms = SOON_MS): Promise<{ value: T | Promise<T> }> =>
	Promise.race([
		work.then(
			(value) => ({ value }),
			() => ({ value: work })
		),
		new Promise<{ value: Promise<T> }>((resolve) => setTimeout(() => resolve({ value: work }), ms))
	]);

const dayOf = (iso: string) => iso.slice(0, 10);

const today = (now: number) => new Date(now).toISOString().slice(0, 10);

const roleIn = (thread: BookingThreadView, did: string) =>
	thread.participants.find((participant) => participant.did === did)?.role;

/** A thread waiting on `viewer`, with its night first when it has one. */
function bookingRow(thread: BookingThreadView, viewer: Viewer, now: number): NeedsRow {
	const title = thread.title ?? 'a booking';
	const act = thread.performer?.name;
	const isBooked = isBookedSide(roleIn(thread, viewer.did));
	const isPast = !!thread.showDate && dayOf(thread.showDate) < today(now);
	const night = thread.showDate ? nightLabel(thread.showDate) : 'No date yet';
	const inquiry = thread.status === 'open' ? 'New inquiry from' : 'From';

	return {
		key: thread.skey,
		scope: act ?? title,
		title: isBooked || !act ? `Reply to ${title}` : `Answer ${act} about ${title}`,
		detail: [
			isPast ? `${night}, date passed` : night,
			isBooked && `${inquiry} ${accountLabel(thread.promoter)}`,
			timeAgo(thread.lastActivityAt, now)
		]
			.filter(Boolean)
			.join(' · '),
		href: `/dashboard/bookings/${thread.skey}`,
		action: 'Reply'
	};
}

/** Nights still to come first, soonest on top, then threads with no date, then ones whose date went by. */
function byNight(a: BookingThreadView, b: BookingThreadView, now: number) {
	const rank = ({ showDate }: BookingThreadView) => {
		if (!showDate) return 1;

		return dayOf(showDate) < today(now) ? 2 : 0;
	};

	return rank(a) - rank(b) || (a.showDate ?? '').localeCompare(b.showDate ?? '');
}

const requestRow = (request: RequestView, now: number): NeedsRow => ({
	key: request.uri,
	scope: requestTitle(request),
	title: 'Update your review request',
	detail: `${requestTitle(request)} · Staff asked for changes · ${timeAgo(request.decision?.at ?? request.updatedAt, now)}`,
	href: requestHref(request),
	action: 'Update'
});

/**
 * How many of {@link needsYou}'s rows there'll be. It reads only the site's index, so every dashboard page can say at
 * once, and Overview can hold the rows' room, however slow the directory is.
 */
export async function needsCount(
	app: { bookings: Pick<BookingService, 'waitingOn'>; requests: Pick<RequestService, 'sentBack'> },
	did: string
): Promise<number> {
	const [replies, sentBack] = await Promise.all([app.bookings.waitingOn(did), app.requests.sentBack(did)]);

	return replies + sentBack;
}

/** What's waiting on `viewer` in the order Overview shows it: bookings, then requests staff sent back. */
export async function needsYou(
	app: { bookings: Pick<BookingService, 'threadsFor'>; requests: Pick<RequestService, 'list'> },
	viewer: Viewer,
	now = Date.now()
): Promise<NeedsRow[]> {
	const [threads, requests] = await Promise.all([
		app.bookings.threadsFor(viewer.did),
		app.requests.list({ requester: viewer.did, status: 'changes_requested' })
	]);

	return [
		...threads
			.filter((thread) => bookingGroup(thread, viewer.did) === 'reply')
			.sort((a, b) => byNight(a, b, now))
			.map((thread) => bookingRow(thread, viewer, now)),
		...requests.map((request) => requestRow(request, now))
	];
}

/**
 * People asking to see a press kit of one of `teams`, the performers whose press kits the viewer manages. It takes
 * the directory to know the kits, so this streams.
 */
export async function accessWaiting(
	{ app, log }: { app: { epks: Pick<EpkService, 'waiting'> }; log: Log },
	teams: PerformerTeam[],
	now = Date.now()
): Promise<NeedsRow[]> {
	try {
		const waiting = await Promise.all(
			teams.slice(0, PERFORMERS_READ).map(async (team) => (await app.epks.waiting(team)).map((ask) => ({ team, ask })))
		);

		return waiting.flat().map(({ team, ask: { epk, requester, createdAt } }): NeedsRow => ({
			key: `${epk.uri} ${requester.did}`,
			scope: team.name,
			title: `Let ${accountLabel(requester)} see ${epk.record.title}?`,
			detail: `Asked ${timeAgo(createdAt, now)}`,
			href: `/dashboard/press-kits/${epk.rkey}/access`,
			action: 'Review'
		}));
	} catch (error) {
		log.warn('could not read who is waiting on a press kit', { err: error });

		return [];
	}
}

/** The line under Overview's lists saying what's with someone else, or null with nothing out. */
export function withOthers(threads: BookingThreadView[], requests: RequestView[], did: string): string | null {
	const waiting = threads.filter((thread) => bookingGroup(thread, did) === 'active');
	const onPromoters = waiting.filter((thread) => isBookedSide(roleIn(thread, did))).length;
	const onDjs = waiting.length - onPromoters;

	const parts = [
		onPromoters &&
			`${pluralize(onPromoters, 'booking')} ${onPromoters === 1 ? 'is waiting on a promoter' : 'are waiting on promoters'}`,
		onDjs && `${pluralize(onDjs, 'booking')} ${onDjs === 1 ? 'is waiting on a DJ' : 'are waiting on DJs'}`,
		requests.length && `${pluralize(requests.length, 'request')} ${requests.length === 1 ? 'is' : 'are'} with staff`
	].filter(Boolean);

	if (!parts.length) return null;

	return `${parts.join(' and ')}. Nothing needed from you.`;
}

const bookingNight = (thread: BookingThreadView, did: string): NightRow => {
	const isConfirmed = thread.status === 'confirmed';
	const act = thread.performer?.name;

	return {
		key: thread.skey,
		date: dayOf(thread.showDate ?? ''),
		title: thread.title ?? 'Booking',
		detail: [
			act ? `Booking ${isBookedSide(roleIn(thread, did)) ? 'for' : 'with'} ${act}` : 'Booking',
			!isConfirmed && 'not confirmed'
		]
			.filter(Boolean)
			.join(' · '),
		href: `/dashboard/bookings/${thread.skey}`,
		tentative: !isConfirmed
	};
};

const plannedNight = (show: PlannerShowView): NightRow => ({
	key: show.rkey,
	date: dayOf(show.details.date ?? ''),
	title: show.details.title,
	detail: ['Planned', show.details.venue, show.lineup.length && pluralize(show.lineup.length, 'DJ')]
		.filter(Boolean)
		.join(' · '),
	href: `/dashboard/planner/shows/${show.rkey}`,
	tentative: true
});

/** A plan, marked Going or Interested, and dashed while it's only Interested. */
const planNight = (plan: Plan): NightRow => ({
	key: plan.uri,
	date: dayOf(plan.startsAt),
	title: plan.name,
	detail: [plan.answer === 'going' ? 'Going' : 'Interested', plan.cancelled && 'Cancelled', plan.venue]
		.filter(Boolean)
		.join(' · '),
	href: plan.href,
	tentative: plan.answer === 'interested'
});

const closeness = (date: string, now: number): NightRow['when'] => {
	if (date === today(now)) return 'Tonight';

	return date === today(now + DAY_MS) ? 'Tomorrow' : undefined;
};

/**
 * Which nights {@link nextNights} returns: `shown` caps the list, the rest only counted in `more`; `ahead` stops it
 * that many days out. `plans` adds the viewer's Going and Interested, null when they couldn't be read.
 */
export type NightWindow = { shown?: number; ahead?: number; plans?: Plan[] | null };

/**
 * The viewer's next nights across shows they announced, bookings, their planner and any `plans`, soonest first. Each
 * source can fail alone: `failed` says some are missing, and the rest still show. A booking that became a show counts
 * once, as the show, and so does a plan for one. The first of two or more unconfirmed bookings a performer of theirs was asked about for one night carries
 * their count as `inquiries`, since that's a clash to sort out.
 */
export async function nextNights(
	{
		app,
		log
	}: {
		app: {
			shows: Pick<ShowService, 'forPerformer'>;
			planner: Pick<PlannerService, 'saves' | 'shows'>;
		} & PlannerApp;
		log: Log;
	},
	viewer: Viewer,
	threads: BookingThreadView[],
	/** The DJ the viewer is, or null while that can't be read. */
	performers: PerformerLink[] | null,
	sections: { promoter: boolean } | null,
	{ shown = 5, ahead = Infinity, plans = [] }: NightWindow = {},
	now = Date.now()
): Promise<{ nights: NightRow[]; more: number; failed: boolean }> {
	const start = today(now);
	const until = Number.isFinite(ahead) ? today(now + ahead * DAY_MS) : '9999';

	const shows = await unlessOffline(log, () =>
		Promise.all((performers ?? []).slice(0, PERFORMERS_READ).map((performer) => app.shows.forPerformer(performer.uri)))
	);

	const planner = !sections || sections.promoter ? await loadPlanner({ app, log }, viewer) : null;

	const announced = (shows ?? []).flat().map(({ uri, event, performer }): NightRow => ({
		key: uri,
		date: dayOf(event.startsAt),
		title: event.name,
		detail: [
			`You play ${formatDate(event.startsAt, { timeStyle: 'short', timeZone: 'UTC', hourCycle: 'h23' })}`,
			event.venue
		]
			.filter(Boolean)
			.join(' · '),
		href: performer.href,
		tentative: false
	}));

	const booked = threads.filter(
		(thread) => thread.showDate && ['open', 'negotiating', 'confirmed'].includes(thread.status)
	);

	const planned = (planner?.shows ?? []).filter((show) => show.details.date);

	const once = new Map<string, NightRow>();

	for (const night of [
		...announced,
		...booked.map((thread) => bookingNight(thread, viewer.did)),
		...planned.map(plannedNight),
		...(plans ?? []).map(planNight)
	]) {
		const same = `${night.date} ${night.title.toLowerCase()}`;

		if (night.date >= start && night.date <= until && !once.has(same))
			once.set(same, { ...night, when: closeness(night.date, now) });
	}

	const nights = [...once.values()].sort((a, b) => a.date.localeCompare(b.date));

	// Asked about one night twice, a performer has to choose; a promoter asking two is building a lineup.
	const asked = new Set(
		booked
			.values()
			.filter((thread) => isBookedSide(roleIn(thread, viewer.did)))
			.map((thread) => thread.skey)
	);

	const asks = Map.groupBy(
		nights.filter((night) => night.tentative && asked.has(night.key)),
		(night) => night.date
	);

	for (const [first, ...rest] of asks.values()) if (rest.length) first.inquiries = rest.length + 1;

	return {
		nights: nights.slice(0, shown),
		more: Math.max(nights.length - shown, 0),
		failed: shows === null || performers === null || plans === null || (!!planner && 'problem' in planner)
	};
}
