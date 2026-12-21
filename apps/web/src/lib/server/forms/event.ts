import { type ActionFailure, fail } from '@sveltejs/kit';
import type { EditChoice, EditRefusal, FieldValues } from '#lib/components/edit/types.ts';
import { MEDIA_MAX, MEDIA_ROLES, SAVE_TOO_LARGE } from '#lib/events.ts';
import { venueClock, venueDay } from '#lib/shows.ts';
import type { EventRecord } from '#lib/types.ts';
import { FieldError, UserError } from '../core';
import { optionalText, text } from '../http';
import { EVENT_MEDIA_MAX_BYTES, EVENT_MEDIA_TYPES } from '../images';
import type { Logger } from '../logger';
import type { EventInput, MediaInput, ZoneChangeError } from '../services/events';
import { dimensions } from './epk';
import { sniffImage } from './sections';
import { unclaimedDjUri } from '../services/unclaimed-djs';
import { blockSubject } from '../venue-blocks';
import { parseCardColors } from './card-colors';

const ZONE_CHANGES = ['clock', 'instant'] as const;

/**
 * An event save's form, or a refusal saying why when it's over the server's BODY_SIZE_LIMIT. adapter-node errors the
 * body with a 413 as it's read, which would otherwise reach the editor as an error with no reason.
 */
export async function readEventForm(request: Request, log: Logger): Promise<FormData | ActionFailure<EditRefusal>> {
	try {
		return await request.formData();
	} catch (cause) {
		const isTooLarge = cause instanceof Error && 'status' in cause && cause.status === 413;

		if (!isTooLarge) throw cause;
		log.warn('an event save was over BODY_SIZE_LIMIT', { err: cause });

		return fail(413, { error: SAVE_TOO_LARGE, reauth: false });
	}
}

/**
 * An event page's form as what saving it writes. Each lineup row names its performer by a handle, an act's page link
 * or an unclaimed DJ's page link, with set times; a row left empty is skipped. Publish is the button that sent it.
 */
export async function parseEventForm(app: Parameters<typeof blockSubject>[0], form: FormData): Promise<EventInput> {
	const name = text(form, 'name', 1200);

	if (!name) throw new FieldError('Give the event a name', 'name');
	const [starts, ends] = [form.getAll('setStart'), form.getAll('setEnd')];
	const lineup: NonNullable<EventInput['lineup']> = [];

	for (const [row, entry] of form.getAll('performer').entries()) {
		const named = entry instanceof File ? '' : entry.trim();

		if (!named) continue;
		// An act goes by its page's link; anyone else by their handle.
		const kind = /(?:^|\/)act\//.test(named) ? 'act' : 'profile';

		const performer =
			unclaimedDjUri(app.core.rootDid, named) ??
			(await blockSubject(app, kind, named).catch((cause: unknown) => {
				throw cause instanceof UserError ? new FieldError(cause.message, 'performer', row) : cause;
			}));

		const [start, end] = [starts[row], ends[row]].map((time) => (time instanceof File ? undefined : time || undefined));
		lineup.push({ performer, start, end });
	}

	return {
		name,
		description: optionalText(form, 'description', 30_000),
		venue: optionalText(form, 'venue', 500),
		date: optionalText(form, 'date', 10),
		start: optionalText(form, 'start', 5),
		end: optionalText(form, 'end', 5),
		tickets: optionalText(form, 'tickets', 2000),
		timeZone: optionalText(form, 'timeZone', 64),
		zoneChange: ZONE_CHANGES.find((choice) => choice === form.get('zoneChange')),
		audience: form.get('audience') === 'private' ? 'private' : 'public',
		lineup,
		cardColors: parseCardColors(form),
		media: await parseEventMedia(form),
		publish: form.get('publish') === 'on'
	};
}

/** A form value as trimmed text, empty for a file or nothing. */
const textOf = (value: FormDataEntryValue | undefined) => (value instanceof File ? '' : (value ?? '').trim());

/**
 * The event's pictures from its form, one row each: a picture it holds (`mediaCid`) or a new file (`mediaFile`), with
 * its role, its alt text and whether it's decorative (`mediaDecorative` holds those rows' numbers). A row with neither
 * is skipped. Each needs alt text unless it's decorative, and a new one has to be a PNG, JPEG, WebP or GIF of at most
 * 10 MB, up to MEDIA_MAX in all.
 */
async function parseEventMedia(form: FormData): Promise<MediaInput[]> {
	const [cids, files, alts, roles] = ['mediaCid', 'mediaFile', 'mediaAlt', 'mediaRole'].map((name) =>
		form.getAll(name)
	);

	const decorative = new Set(form.getAll('mediaDecorative'));
	const media: MediaInput[] = [];

	for (const [row, value] of roles.entries()) {
		const entry = files[row];
		const file = entry instanceof File && entry.size > 0 ? entry : null;
		const keep = textOf(cids[row]);
		const isDecorative = decorative.has(String(row));
		const alt = isDecorative ? '' : textOf(alts[row]).slice(0, 2000);
		const refuse = (message: string) => new FieldError(message, 'mediaAlt', row);

		if (!file && !keep) continue;

		if (media.length === MEDIA_MAX) throw refuse(`An event can have up to ${MEDIA_MAX} images`);

		if (!alt && !isDecorative) throw refuse('Describe the image, or mark it decorative');
		const described = { role: MEDIA_ROLES.find((known) => known === value) ?? 'flyer', ...(alt && { alt }) };

		if (!file) {
			media.push({ ...described, keep });
			continue;
		}

		if (!EVENT_MEDIA_TYPES.has(file.type)) throw refuse(`${file.name} isn't a PNG, JPEG, WebP or GIF image`);

		if (file.size > EVENT_MEDIA_MAX_BYTES) throw refuse(`${file.name} is over 10 MB`);
		const bytes = new Uint8Array(await file.arrayBuffer());
		const size = sniffImage(bytes, file.type) && dimensions(bytes);

		if (!size) throw refuse(`${file.name} isn't the image type it claims to be`);
		media.push({ ...described, upload: { bytes, mimeType: file.type, ...size } });
	}

	return media;
}

/**
 * An event's saved page as its form's text values, for a save that met a newer version. The venue and the lineup are
 * pickers and rows rather than text, so they're left to what this editor has.
 */
export const eventValues = (event: EventRecord): FieldValues => ({
	name: event.name,
	description: event.description ?? '',
	date: event.startsAt ? venueDay(event.startsAt) : '',
	start: event.startsAt ? venueClock(event.startsAt) : '',
	end: event.endsAt ? venueClock(event.endsAt) : '',
	timeZone: event.timeZone ?? '',
	tickets: event.tickets ?? '',
	audience: event.audience === 'public' ? 'public' : 'private'
});

/** The last part of a time zone's name, the way people say it: Europe/Berlin is Berlin, America/New_York New York. */
const zoneCity = (zone: string) => zone.split('/').at(-1)!.replaceAll('_', ' ');

/**
 * What the editor is asked when a save would move the times onto another clock (ZoneChangeError): keep the times as
 * entered on the new clock, or the same moments, each with the start it would save there.
 */
export function zoneChoice({ to, options }: ZoneChangeError, hasVenue: boolean): EditChoice {
	const [clock, instant] = [options.clock, options.instant].map(venueClock);
	const dayAfter = venueDay(options.instant) > venueDay(options.clock) ? ' the next day' : '';
	const dayBefore = venueDay(options.instant) < venueDay(options.clock) ? ' the day before' : '';
	const moment = `${instant} ${zoneCity(to)}${dayAfter}${dayBefore}`;
	const lead = hasVenue ? `The venue is in ${to}.` : `The times move to ${to}.`;

	return {
		name: 'zoneChange',
		question: `${lead} Keep ${clock} on its clock (${clock} ${zoneCity(to)}), or keep the same moment (${moment})?`,
		options: [
			{ value: 'clock', label: `Keep ${clock} on its clock` },
			{ value: 'instant', label: 'Keep the same moment' }
		]
	};
}
