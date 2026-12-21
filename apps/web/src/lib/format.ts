import { languageOf } from './locale.ts';
import { FEE_TIERS, labelFor, PERFORMER_KINDS } from './taxonomy/options';
import { addressOf } from './places.ts';
import type {
	AccountView,
	DjSetView,
	Fee,
	ProfileRecord,
	RecordLocation,
	RequestKind,
	RequestView,
	StrongRef
} from './types';

export function shortDid(did: string): string {
	if (did.length <= 24) return did;

	return `${did.slice(0, 14)}…${did.slice(-6)}`;
}

export function accountLabel(account: AccountView | null | undefined): string {
	if (!account) return 'unknown';

	return account.handle ? `@${account.handle}` : shortDid(account.did);
}

/** The name a profile goes by: a DJ's alias while their performer section is on, else their own name. */
export const stageName = (record: Pick<ProfileRecord, 'basics' | 'performer' | 'alias'>): string =>
	(record.performer && record.alias) || record.basics.name;

/** A performer's name on one line, as an option or chip holds it, with what tells them apart (LOC-639) when there's any. */
export const withDetail = (name: string, detail?: string) => (detail ? `${name} (${detail})` : name);

/** What each kind of review request is called in lists. */
export const REQUEST_KIND_LABEL: Record<RequestKind, string> = {
	claim: 'Claim',
	list: 'Listing'
};

/** Who or what a request is about: the requester for a listing request, or the venue or unclaimed DJ a claim is for. */
export function requestSubject(request: Pick<RequestView, 'kind' | 'venue' | 'performer' | 'requester'>): string {
	if (request.kind === 'list') return accountLabel(request.requester);

	return request.venue?.name ?? request.performer?.name ?? 'Unclaimed DJ';
}

/** A request's name on every list and page that shows one: its kind and what it's about. */
export function requestTitle(request: Pick<RequestView, 'kind' | 'venue' | 'performer' | 'requester'>): string {
	return `${REQUEST_KIND_LABEL[request.kind]}: ${requestSubject(request)}`;
}

/** Where an account's profile is: at its handle, or at its DID when it has no verified handle. */
export function profileHref(account: AccountView): string {
	return `/@${account.handle ?? account.did}`;
}

/**
 * Where `url` goes when it's `/@me`, the viewer's own profile, which the server redirects to: their profile with the
 * query and `#field` kept. The app's own navigation drops the hash when it follows a redirect, so it goes here
 * instead (`/@me?edit#bio` from onboarding). Null for any other address, or with nobody signed in.
 */
export function ownProfileUrl(url: URL, viewer: AccountView | null): string | null {
	if (url.pathname !== '/@me' || !viewer) return null;

	return `${profileHref(viewer)}${url.search}${url.hash}`;
}

/**
 * A set's page, from the set's at:// URI: under its DJ's handle when it's known, else their DID, which the page sends
 * on to the handle.
 */
export function setHref(uri: string, handle: string | null = null): string {
	const [did, , rkey] = uri.slice('at://'.length).split('/');

	return `${profileHref({ did, handle })}/sets/${rkey}`;
}

// Dates, times and numbers below are in the reader's language (languageOf).

const RELATIVE: Record<'long' | 'narrow', Intl.RelativeTimeFormatOptions> = {
	long: { numeric: 'auto' },
	/** "2h ago", for a stamp at the end of a row. */
	narrow: { numeric: 'auto', style: 'narrow' }
};

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
	['year', 365 * 86_400],
	['month', 30 * 86_400],
	['week', 7 * 86_400],
	['day', 86_400],
	['hour', 3600],
	['minute', 60]
];

export function timeAgo(
	iso: string | null | undefined,
	now = Date.now(),
	style: keyof typeof RELATIVE = 'long'
): string {
	if (!iso) return '';
	const seconds = (Date.parse(iso) - now) / 1000;

	for (const [unit, size] of UNITS) {
		if (Math.abs(seconds) >= size)
			return new Intl.RelativeTimeFormat(languageOf(), RELATIVE[style]).format(Math.round(seconds / size), unit);
	}

	return 'just now';
}

export function formatDate(
	iso: string | null | undefined,
	options: Intl.DateTimeFormatOptions = { dateStyle: 'medium' }
): string {
	if (!iso) return '';
	const date = new Date(iso);

	return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(languageOf(), options).format(date);
}

export function formatDateTime(iso: string | null | undefined): string {
	return formatDate(iso, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Show dates hold the wall-clock time entered for the venue as if it were UTC, so they're shown in UTC. */
export function formatShowDate(iso: string | null | undefined, withTime = false): string {
	const options: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeZone: 'UTC' };

	if (withTime) options.timeStyle = 'short';

	return formatDate(iso, options);
}

/** A datetime written with its venue's UTC offset as a show date: the venue's clock, kept as UTC. */
export const asShowDate = (iso: string): string => `${iso.slice(0, 19)}Z`;

/**
 * How a show date's night is written, in UTC as show dates are. In English the day comes first, as British English
 * writes it; another language takes its own order.
 */
export const nightFormat = (options: Intl.DateTimeFormatOptions) =>
	new Intl.DateTimeFormat(languageOf() === 'en' ? 'en-GB' : languageOf(), { ...options, timeZone: 'UTC' });

/** A night the way lists lead with it, like "Sat 14 Nov", from a show date, and `withYear`, like "Sat 14 Nov 2025". */
export const nightLabel = (iso: string, withYear = false): string =>
	nightFormat({ weekday: 'short', day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined })
		.format(new Date(iso))
		.replace(',', '');

/** A fee level's tier, like "Established". What it costs is private, in the performer's booking details. */
export function feeLabel(fee: Fee): string {
	return labelFor(FEE_TIERS, fee.tier);
}

/** The first fee level, and how many more there are, for one-line listings. Empty without fees. */
export function feeSummary(performer: { fees?: Fee[] }): string {
	const [first, ...rest] = performer.fees ?? [];

	if (!first) return '';

	return rest.length ? `${feeLabel(first)} +${rest.length}` : feeLabel(first);
}

export function kindLabel(kind: string): string {
	return labelFor(PERFORMER_KINDS, kind);
}

/** A record's place as a line of text, or '' when it has none this app can show (another app's kind of location). */
export function placeLabel(location: RecordLocation | undefined): string {
	const { locality, region, country } = addressOf(location) ?? {};

	// A city that's its own region (Berlin, Berlin) is named once.
	return [locality, region === locality ? undefined : region, country].filter(Boolean).join(', ');
}

export function initials(name: string): string {
	const parts = name
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.trim()
		.split(/\s+/)
		.filter(Boolean);

	if (parts.length === 0) return '?';

	return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[1][0]).toUpperCase();
}

/** A stable hue per string, for avatar fallbacks. */
export function hueFor(value: string): number {
	let hash = 0;

	for (const char of value) hash = (hash * 31 + char.codePointAt(0)!) % 360;

	return hash;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
	return `${count.toLocaleString(languageOf())} ${count === 1 ? singular : plural}`;
}

/** A DJ set in one line: its title (or venue), and the day it was played. */
export function djSetLabel(set: Pick<DjSetView, 'title' | 'venue' | 'date'>): string {
	return `${set.title ?? set.venue ?? 'Untitled set'} · ${formatShowDate(set.date)}`;
}

/** A mix's set picker value: the set's URI and the CID of the version picked (read by setRef in forms/sections.ts). */
export const setPickerValue = (ref: StrongRef | undefined): string => (ref ? `${ref.uri} ${ref.cid}` : '');
