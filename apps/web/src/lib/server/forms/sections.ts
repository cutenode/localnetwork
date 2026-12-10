import { MIX_REPORT_MAX_BYTES } from '#lib/mix/report.ts';
import { parseMixReportText } from '#lib/mix/schema.ts';
import { COLLECTION } from '#lib/nsid.ts';
import { normalizeGenres } from '#lib/taxonomy/genres.ts';
import { FEE_TIERS, FORMATS, isOneOf, LINK_KINDS, PROJECT_KINDS, SET_TYPES } from '#lib/taxonomy/options.ts';
import { feeLevels } from '#lib/format.ts';
import { feeRows, strings } from '#lib/form-values.ts';
import type {
	BasicsSection,
	BlobRefJson,
	Location,
	Mix,
	PerformerSection,
	ProfileFormValues,
	ProfileLink,
	PromoterSection,
	ProjectDetails,
	ProjectFee,
	ProjectProfile,
	StrongRef
} from '#lib/types.ts';
import { parsePublicRecordUri } from '../atproto/spaces';
import { FieldError, UserError } from '../core';
import { all, CID, currencyCode, limit, optionalInt, optionalText, text, wholeNumber } from '../http';
import { AVATAR_TYPES } from '../images';

const AVATAR_MAX_BYTES = 1_000_000;

function toUrl(value: string, field: string, name: string, row: number): string {
	let parsed: URL;

	try {
		parsed = new URL(value.includes('://') ? value : `https://${value}`);
	} catch {
		throw new FieldError(`${field} is not a valid link`, name, row);
	}

	if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
		throw new FieldError(`${field} must be a web link`, name, row);

	return parsed.toString();
}

/** Each distinct link in a repeated URL field, mapped to the form row it first appears in. */
function linkRows(form: FormData, field: string, label: string): Map<string, number> {
	const rows = new Map<string, number>();
	strings(form, field).forEach((raw, row) => {
		const value = raw.trim();

		if (!value) return;
		const url = toUrl(value, label, field, row);

		if (!rows.has(url)) rows.set(url, row);
	});

	return rows;
}

/**
 * A mix's set picker value: the set's URI and the CID of the version picked, space-separated (see
 * PerformerFields.svelte), or nothing. Whether the set exists and whose it is gets checked when root publishes.
 */
function setRef(value: string, row: number): StrongRef | undefined {
	if (!value) return undefined;
	const [uri = '', cid = ''] = value.split(' ');

	if (parsePublicRecordUri(uri)?.collection !== COLLECTION.djSet || !CID.test(cid))
		throw new FieldError('Pick a set from the list', 'mixSet', row);

	return { uri, cid };
}

/**
 * Where someone is, from the place picker's fields: required for a project, optional on a profile (left out when
 * every field is empty). `missing` is the error for a place without a city.
 */
export function parseLocation(form: FormData, required: boolean, missing: string): Location | undefined {
	const city = limit('City', text(form, 'city', 1000), 100);
	const country = text(form, 'country', 8).toUpperCase();
	const region = limit('Region', optionalText(form, 'region', 1000), 100);

	if (!required && !city && !country && !region) return undefined;

	if (!city) throw new FieldError(missing, 'city');

	if (!/^[A-Z]{2}$/.test(country))
		throw new FieldError('Use a two-letter country code (like US, GB, or DE)', 'country');
	const latE6 = optionalInt(form, 'latE6', -90_000_000, 90_000_000);
	const lngE6 = optionalInt(form, 'lngE6', -180_000_000, 180_000_000);
	const location: Location = { city, country };

	if (region) location.region = region;

	if (latE6 !== undefined && lngE6 !== undefined) {
		location.latE6 = latE6;
		location.lngE6 = lngE6;
	}

	return location;
}

/**
 * The basics every profile and project has (`computer.localnetwork.section.defs#basics`), from BasicsFields: name,
 * pronouns, bio and links. The place and the avatar are parsed on their own (parseLocation, parseAvatar), since
 * projects and profiles treat them differently. `unnamed` is the error for a missing name.
 */
export function parseBasics(form: FormData, unnamed: string): Omit<BasicsSection, 'location' | 'avatar'> {
	const name = limit('Name', text(form, 'name', 640), 64);

	if (!name) throw new FieldError(unnamed, 'name');
	const basics: Omit<BasicsSection, 'location' | 'avatar'> = { name };
	const bio = limit('Bio', optionalText(form, 'bio', 30_000), 3000);

	if (bio) basics.bio = bio;
	const pronouns = limit('Pronouns', optionalText(form, 'pronouns', 200), 24);

	if (pronouns) basics.pronouns = pronouns;
	const linkKinds = strings(form, 'linkKind');
	const linkLabels = strings(form, 'linkLabel');

	const links: ProfileLink[] = [...linkRows(form, 'linkUrl', 'A link')].map(([url, row]) => {
		const linkKind = linkKinds[row] || 'other';
		const label = limit('A link label', (linkLabels[row] ?? '').trim() || undefined, 64);
		const link: ProfileLink = { kind: isOneOf(LINK_KINDS, linkKind) ? linkKind : 'other', url };

		if (label) link.label = label;

		return link;
	});

	if (links.length) basics.links = links;

	return basics;
}

/**
 * What promoters need to book a performer (`computer.localnetwork.section.defs#performer`), from PerformerFields, with
 * friendly errors. Every field is optional; a project also needs genres, which parseProfile checks.
 */
export function parsePerformer(form: FormData): PerformerSection {
	const genres = normalizeGenres(all(form, 'genres', 40).flatMap((value) => value.split(',')));
	const formats = all(form, 'formats').filter((value) => isOneOf(FORMATS, value));
	const setTypes = all(form, 'setTypes').filter((value) => isOneOf(SET_TYPES, value));
	const mixTitles = strings(form, 'mixTitle');
	const mixDurations = strings(form, 'mixDuration');
	const mixYears = strings(form, 'mixYear');
	const mixSets = strings(form, 'mixSet');

	const mixes: Mix[] = [...linkRows(form, 'mixUrl', 'A mix link')].map(([url, row]) => {
		const durationMinutes = wholeNumber((mixDurations[row] ?? '').trim(), 'mixDuration', 1, 1440);
		const year = wholeNumber((mixYears[row] ?? '').trim(), 'mixYear', 1950, 2100);
		const set = setRef((mixSets[row] ?? '').trim(), row);
		const mix: Mix = { title: limit('Mix title', (mixTitles[row] ?? '').trim() || 'Mix', 120)!, url };

		if (durationMinutes !== undefined) mix.durationMinutes = durationMinutes;

		if (year !== undefined) mix.year = year;

		if (set) mix.set = set;

		return mix;
	});

	const lines = text(form, 'highlights', 20_000)
		.split('\n')
		.map((line) => line.trim())
		.filter(Boolean);

	const highlights = [...new Set(lines)].map((line) => limit('Each highlight', line, 120)!);

	if (highlights.length > 12) throw new FieldError('Add up to 12 highlights', 'highlights');

	const setMin = optionalInt(form, 'setMin', 15, 720);
	const setMax = optionalInt(form, 'setMax', 15, 720);

	if (setMin && setMax && setMin > setMax)
		throw new FieldError('Shortest set is longer than the longest set', 'setMax');
	const capacityMin = optionalInt(form, 'capacityMin', 0, 1_000_000);
	const capacityMax = optionalInt(form, 'capacityMax', 0, 1_000_000);

	if (capacityMin !== undefined && capacityMax !== undefined && capacityMin > capacityMax) {
		throw new FieldError('Smallest room is bigger than the biggest room', 'capacityMax');
	}

	const fees = feeRows(form).flatMap((row, index): ProjectFee[] => {
		const label = limit('A fee label', row.label || undefined, 64);
		const currency = currencyCode(row.currency);
		const minAmount = wholeNumber(row.minAmount, 'feeMin', 0, 10_000_000);
		const maxAmount = wholeNumber(row.maxAmount, 'feeMax', 0, 10_000_000);

		if (!row.tier) {
			if (label || currency || minAmount !== undefined || maxAmount !== undefined)
				throw new FieldError('Pick a fee tier for each fee, or clear its row', 'feeTier', index);

			return [];
		}

		if (!isOneOf(FEE_TIERS, row.tier)) throw new FieldError('Pick a fee tier', 'feeTier', index);

		if (minAmount !== undefined && maxAmount !== undefined && minAmount > maxAmount)
			throw new FieldError('Minimum fee is above the maximum', 'feeMax', index);
		const fee: ProjectFee = { tier: row.tier };

		if (label) fee.label = label;

		if (currency) fee.currency = currency;

		if (minAmount !== undefined) fee.minAmount = minAmount;

		if (maxAmount !== undefined) fee.maxAmount = maxAmount;

		return [fee];
	});

	const radiusKm = optionalInt(form, 'travelRadiusKm', 0, 20_000);
	const international = form.get('international') === 'on';
	const travelNotes = limit('Travel notes', optionalText(form, 'travelNotes', 3000), 300);
	const performer: PerformerSection = {};
	const tagline = limit('Tagline', optionalText(form, 'tagline', 1400), 140);

	if (tagline) performer.tagline = tagline;

	if (genres.length) performer.genres = genres;

	if (radiusKm !== undefined || international || travelNotes) {
		performer.travel = {};

		// Someone open to international bookings has no distance, even one a form without scripts still sent.
		if (radiusKm !== undefined && !international) performer.travel.radiusKm = radiusKm;

		if (international) performer.travel.international = international;

		if (travelNotes) performer.travel.notes = travelNotes;
	}

	if (formats.length) performer.formats = formats;

	if (setTypes.length) performer.setTypes = setTypes;

	if (setMin || setMax) {
		performer.setLength = {};

		if (setMin) performer.setLength.minMinutes = setMin;

		if (setMax) performer.setLength.maxMinutes = setMax;
	}

	const activeSince = optionalInt(form, 'activeSince', 1950, new Date().getFullYear());

	if (activeSince) performer.activeSince = activeSince;

	if (capacityMin !== undefined || capacityMax !== undefined) {
		performer.capacity = {};

		if (capacityMin !== undefined) performer.capacity.min = capacityMin;

		if (capacityMax !== undefined) performer.capacity.max = capacityMax;
	}

	if (fees.length) performer.fees = fees;

	if (mixes.length) performer.mixes = mixes;

	if (highlights.length) performer.highlights = highlights;
	const lookingFor = limit('What you are looking for', optionalText(form, 'lookingFor', 5000), 500);

	if (lookingFor) performer.lookingFor = lookingFor;

	return performer;
}

/** Where a promoter books (`computer.localnetwork.section.defs#promoter`), from PromoterFields' city rows. */
export function parsePromoter(form: FormData): PromoterSection {
	const [cities, regions, countries] = ['bookCity', 'bookRegion', 'bookCountry'].map((field) =>
		strings(form, field).map((value) => value.trim())
	);

	const rows = Array.from({ length: Math.max(cities.length, regions.length, countries.length) }).flatMap(
		(_, row): Location[] => {
			const city = limit('City', cities[row] ?? '', 100);
			const country = (countries[row] ?? '').toUpperCase();
			const region = limit('Region', regions[row] || undefined, 100);

			if (!city && !country && !region) return [];

			if (!city) throw new FieldError('Name each city you book in, or clear its row', 'bookCity', row);

			if (!/^[A-Z]{2}$/.test(country))
				throw new FieldError(`Use a two-letter country code for ${city} (like US, GB, or DE)`, 'bookCountry', row);

			return [region ? { city, region, country } : { city, country }];
		}
	);

	const seen = new Set<string>();

	const unique = rows.filter((place) => {
		const key = `${place.city.toLowerCase()}|${place.country}`;

		return !seen.has(key) && seen.add(key);
	});

	if (unique.length > 12) throw new UserError('Add up to 12 cities');

	return unique.length ? { cities: unique } : {};
}

/** Parses the shared project form into a lexicon-shaped profile, with friendly errors. */
export function parseProfile(form: FormData): ProjectProfile {
	const { name, ...basics } = parseBasics(form, 'Give the project a name');
	const kind = text(form, 'kind', 32) || 'solo';

	if (!isOneOf(PROJECT_KINDS, kind)) throw new UserError('Pick what kind of project this is');
	const { genres = [], ...performer } = parsePerformer(form);

	if (genres.length === 0) throw new FieldError('Add at least one genre', 'genres');
	const location = parseLocation(form, true, 'Add the city the project is based in')!;

	return { name, kind, genres, location, ...basics, ...performer };
}

export function parseDetails(form: FormData): ProjectDetails {
	const details: ProjectDetails = {};
	const email = optionalText(form, 'bookingEmail', 320);

	if (email) {
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
			throw new FieldError('That booking email does not look right', 'bookingEmail');
		details.bookingEmail = email;
	}

	const phone = optionalText(form, 'bookingPhone', 64);

	if (phone) details.bookingPhone = phone;
	const rateNotes = limit('Rate notes', optionalText(form, 'rateNotes', 10_000), 1000);

	if (rateNotes) details.rateNotes = rateNotes;
	const techRider = limit('Tech rider', optionalText(form, 'techRider', 20_000), 2000);

	if (techRider) details.techRider = techRider;
	const hospitality = limit('Hospitality', optionalText(form, 'hospitality', 10_000), 1000);

	if (hospitality) details.hospitality = hospitality;

	return details;
}

export async function parseAvatar(form: FormData): Promise<{ bytes: Uint8Array; mimeType: string } | undefined> {
	const file = form.get('avatar');

	if (!(file instanceof File) || file.size === 0) return undefined;

	if (!AVATAR_TYPES.has(file.type)) throw new FieldError('Upload a PNG, JPEG, or WebP image', 'avatar');

	if (file.size > AVATAR_MAX_BYTES) throw new FieldError('Images can be at most 1 MB', 'avatar');
	const bytes = new Uint8Array(await file.arrayBuffer());

	if (!sniffImage(bytes, file.type)) throw new FieldError("That file isn't the image type it claims to be", 'avatar');

	return { bytes, mimeType: file.type };
}

export type Upload = { bytes: Uint8Array; mimeType: string };

/**
 * A page's basics with their place, which can be left empty, and what its form does to the avatar: a new upload,
 * removing it (`removeAvatar`), or keeping it. `unnamed` is the error for a missing name, `unplaced` for a place
 * without a city.
 */
export async function parseBasicsPage(
	form: FormData,
	unnamed: string,
	unplaced: string
): Promise<{ basics: Omit<BasicsSection, 'avatar'>; avatar: { upload: Upload } | 'keep' | 'remove' }> {
	const basics = parseBasics(form, unnamed);
	const location = parseLocation(form, false, unplaced);
	const upload = await parseAvatar(form);

	return {
		basics: location ? { ...basics, location } : basics,
		avatar: upload ? { upload } : form.get('removeAvatar') === 'on' ? 'remove' : 'keep'
	};
}

/**
 * Mix tracklists from a performer section's form, aligned with `profile.mixes`. A newly chosen file is
 * validated and re-serialized (so only fields this site knows are published) and returned as an
 * upload; otherwise the mix keeps the tracklist it had (`mixTracklistCid`), but only when one of
 * `previous` already holds that blob, so a form can't point a mix at someone else's file.
 */
export async function withTracklists<T extends { mixes?: Mix[] }>(
	form: FormData,
	profile: T,
	previous: ({ mixes?: Mix[] } | null | undefined)[] = []
): Promise<{ profile: T; tracklists: (Upload | undefined)[] }> {
	const rows = linkRows(form, 'mixUrl', 'A mix link');
	const cids = strings(form, 'mixTracklistCid');
	const files = form.getAll('mixTracklist');
	// A file on a row parseProfile dropped would otherwise vanish without a word.
	const titles = strings(form, 'mixTitle');

	for (const [row, raw] of strings(form, 'mixUrl').entries()) {
		const file = files[row];

		if (!(file instanceof File) || file.size === 0) continue;

		if (!raw.trim()) throw new FieldError('Add a link for the mix before attaching its tracklist', 'mixUrl', row);

		if (rows.get(toUrl(raw.trim(), 'A mix link', 'mixUrl', row)) !== row)
			throw new FieldError(
				`“${titles[row]?.trim() || 'Mix'}” is listed twice. Add its tracklist to the first one`,
				'mixUrl',
				row
			);
	}

	const known = new Map<string, BlobRefJson>();

	for (const p of previous)
		for (const m of p?.mixes ?? []) if (m.tracklist) known.set(m.tracklist.ref.$link, m.tracklist);
	const mixes = [...(profile.mixes ?? [])];
	const tracklists: (Upload | undefined)[] = [];

	for (const [index, mix] of mixes.entries()) {
		// The form row parseProfile took this mix from; its file and tracklist inputs share that row.
		const row = rows.get(mix.url);

		if (row === undefined) continue;
		const file = files[row];

		if (file instanceof File && file.size > 0) {
			if (file.size > MIX_REPORT_MAX_BYTES)
				throw new FieldError(`The tracklist for “${mix.title}” is over 1 MB`, 'mixTracklist', row);
			const result = parseMixReportText(new Uint8Array(await file.arrayBuffer()));

			if (!result.ok) throw new FieldError(`The tracklist for “${mix.title}”: ${result.error}`, 'mixTracklist', row);
			tracklists[index] = {
				bytes: new TextEncoder().encode(JSON.stringify(result.report)),
				mimeType: 'application/json'
			};
		} else {
			const kept = known.get(cids[row]?.trim() ?? '');

			if (kept) mixes[index] = { ...mix, tracklist: kept };
		}
	}

	return { profile: mixes.length ? { ...profile, mixes } : profile, tracklists };
}

/** Checks magic bytes so a renamed file can't masquerade as an image. */
export function sniffImage(bytes: Uint8Array, mimeType: string): boolean {
	const starts = (...sig: number[]) => sig.every((byte, index) => bytes[index] === byte);

	if (mimeType === 'image/png') return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

	if (mimeType === 'image/jpeg') return starts(0xff, 0xd8, 0xff);

	if (mimeType === 'image/webp')
		return (
			starts(0x52, 0x49, 0x46, 0x46) &&
			bytes[8] === 0x57 &&
			bytes[9] === 0x45 &&
			bytes[10] === 0x42 &&
			bytes[11] === 0x50
		);

	return false;
}

/** A place as the place picker's fields. */
function locationValues(location: Location | undefined) {
	return {
		city: location?.city,
		region: location?.region,
		country: location?.country,
		latE6: location?.latE6,
		lngE6: location?.lngE6
	} satisfies ProfileFormValues;
}

/** The basics as BasicsFields' values. */
export function basicsToValues(basics: Omit<BasicsSection, 'avatar'>) {
	return {
		name: basics.name,
		bio: basics.bio,
		pronouns: basics.pronouns,
		links: basics.links ?? [],
		...locationValues(basics.location)
	} satisfies ProfileFormValues;
}

/** A performer section (or a project's profile, which has its fields) as PerformerFields' values. */
export function performerToValues(performer: PerformerSection & Pick<ProjectProfile, 'fee'>) {
	return {
		tagline: performer.tagline,
		genres: (performer.genres ?? []).join(', '),
		travelRadiusKm: performer.travel?.radiusKm,
		international: performer.travel?.international,
		travelNotes: performer.travel?.notes,
		formats: performer.formats ?? [],
		setTypes: performer.setTypes ?? [],
		setMin: performer.setLength?.minMinutes,
		setMax: performer.setLength?.maxMinutes,
		activeSince: performer.activeSince,
		capacityMin: performer.capacity?.min,
		capacityMax: performer.capacity?.max,
		fees: feeLevels(performer).map((fee) => ({
			label: fee.label ?? '',
			tier: fee.tier,
			currency: fee.currency ?? '',
			minAmount: String(fee.minAmount ?? ''),
			maxAmount: String(fee.maxAmount ?? '')
		})),
		mixes: performer.mixes ?? [],
		highlights: (performer.highlights ?? []).join('\n'),
		lookingFor: performer.lookingFor
	} satisfies ProfileFormValues;
}

/** A promoter section as PromoterFields' city rows. */
export function promoterToValues(promoter: PromoterSection) {
	return {
		cities: (promoter.cities ?? []).map((place) => ({
			city: place.city,
			region: place.region ?? '',
			country: place.country
		}))
	} satisfies ProfileFormValues;
}

/** Turns a profile back into flat form values, for re-rendering forms. */
export function profileToValues(profile: ProjectProfile | undefined, details?: ProjectDetails | null) {
	if (!profile) return { ...details } satisfies ProfileFormValues;

	return {
		...basicsToValues(profile),
		kind: profile.kind,
		...performerToValues(profile),
		...details
	} satisfies ProfileFormValues;
}
