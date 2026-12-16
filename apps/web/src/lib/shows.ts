import { placeValues } from './places.ts';
import type { ShowDetails, ShowEvent } from './types';

/** The most upcoming shows a performer's page lists. */
export const PERFORMER_SHOWS = 20;

/** The lexicon-community calendar event statuses this app writes. */
export const EVENT_STATUS = {
	scheduled: 'community.lexicon.calendar.event#scheduled',
	rescheduled: 'community.lexicon.calendar.event#rescheduled',
	cancelled: 'community.lexicon.calendar.event#cancelled'
} as const;

/** The announce form's fields, as text. */
export type ShowFormValues = {
	name: string;
	date: string;
	start: string;
	end: string;
	venue: string;
	city: string;
	region: string;
	country: string;
	latE6: string;
	lngE6: string;
	tickets: string;
	cancelled: boolean;
	/** The versions of the show and its calendar event the edit form shows, which its save swaps on. Empty for none. */
	showCid: string;
	eventCid: string;
};

export const showFormDefaults: ShowFormValues = {
	name: '',
	date: '',
	start: '22:00',
	end: '',
	venue: '',
	city: '',
	region: '',
	country: '',
	latE6: '',
	lngE6: '',
	tickets: '',
	cancelled: false,
	showCid: '',
	eventCid: ''
};

/** The venue's day of a show time, YYYY-MM-DD: show times are written with the venue's offset. */
export const venueDay = (time: string) => time.slice(0, 10);

/** The venue's clock time of a show time, HH:MM. */
export const venueClock = (time: string) => time.slice(11, 16);

/** A show's hours on the venue's clock, "23:00 to 06:00". Lists show its day beside them. */
export function showHours(show: Pick<ShowEvent, 'startsAt' | 'endsAt'>): string {
	const start = venueClock(show.startsAt);

	return show.endsAt ? `${start} to ${venueClock(show.endsAt)}` : start;
}

export const isCancelled = (show: Pick<ShowEvent, 'status'>) => show.status === EVENT_STATUS.cancelled;

/**
 * The announce form filled in from a booking's show details, whose date is the venue's clock stored as UTC, and
 * `point`, the coordinates of the show's city (`CityPoints`), when it has one.
 */
export function bookingValues(show: ShowDetails, point: { latE6: number; lngE6: number } | null): ShowFormValues {
	const { city, region, country } = placeValues(show.location);

	return {
		...showFormDefaults,
		name: show.title,
		date: show.date ? venueDay(show.date) : '',
		start: show.date ? venueClock(show.date) : showFormDefaults.start,
		venue: show.venue ?? '',
		city,
		region,
		country,
		latE6: point?.latE6.toString() ?? '',
		lngE6: point?.lngE6.toString() ?? ''
	};
}

/** The booking inquiry form's fields, as text. */
export type InquiryFormValues = Record<
	| 'title'
	| 'date'
	| 'time'
	| 'setMinutes'
	| 'venue'
	| 'capacity'
	| 'budgetAmount'
	| 'currency'
	| 'budgetTier'
	| 'setType'
	| 'genres',
	string
>;

export const inquiryDefaults: InquiryFormValues = {
	title: '',
	date: '',
	time: '22:00',
	setMinutes: '',
	venue: '',
	capacity: '',
	budgetAmount: '',
	currency: 'USD',
	budgetTier: '',
	setType: '',
	genres: ''
};

/** The booking inquiry form filled in from a planner show, whose date is the venue's clock stored as UTC. */
export function inquiryValues(show: ShowDetails): InquiryFormValues {
	return {
		title: show.title,
		date: show.date ? venueDay(show.date) : '',
		time: show.date ? venueClock(show.date) : inquiryDefaults.time,
		setMinutes: show.setMinutes?.toString() ?? '',
		venue: show.venue ?? '',
		capacity: show.capacity?.toString() ?? '',
		budgetAmount: show.budget?.amount.toString() ?? '',
		currency: show.budget?.currency ?? inquiryDefaults.currency,
		budgetTier: show.budgetTier ?? '',
		setType: show.setType ?? '',
		genres: show.genres?.join(', ') ?? ''
	};
}
