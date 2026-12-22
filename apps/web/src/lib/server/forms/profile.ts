import type { FieldValues } from '#lib/components/edit/types.ts';
import type { ProfileRecord, ProfileFormValues } from '#lib/types.ts';
import {
	basicsToValues,
	parseBasicsPage,
	parsePerformer,
	parsePromoter,
	performerToValues,
	promoterToValues,
	withTracklists
} from './sections';
import { limit, optionalText } from '../http';
import type { ProfileInput } from '../services/profiles';

/** The sections the profile form can turn on, beside the basics every profile has. */
export const SECTIONS = ['performer', 'promoter'] as const;

export type Section = (typeof SECTIONS)[number];

/** The sections a profile has on: those whose object is present, even empty. */
export function sectionsOf(record: Pick<ProfileRecord, Section> | undefined): Record<Section, boolean> {
	return { performer: !!record?.performer, promoter: !!record?.promoter };
}

/**
 * The profile form as what saving writes: the basics, and only the sections whose `section` box is ticked (the fields
 * of the others are ignored, since turning a section off drops what's in it). `previous` is the profile the form
 * was opened on, whose tracklists a mix may keep and whose pronouns stay.
 */
export async function parseProfileForm(
	form: FormData,
	previous: ProfileRecord | undefined
): Promise<Omit<ProfileInput, 'swap'>> {
	const on = new Set(form.getAll('section'));

	const {
		basics: { pronouns: _, ...basics },
		avatar
	} = await parseBasicsPage(form, 'Add your name', "Add the city you're based in, or clear the place");

	// A person's pronouns come from their Bluesky profile, which the form shows but doesn't change, so the ones the
	// profile kept before stay as they were, for pages to fall back on.
	const { pronouns } = previous?.basics ?? {};

	const input: Omit<ProfileInput, 'swap'> = { basics: { ...basics, ...(pronouns && { pronouns }) }, avatar };

	if (on.has('performer')) {
		const { profile: performer, tracklists } = await withTracklists(form, parsePerformer(form), [previous?.performer]);
		input.performer = performer;
		input.tracklists = tracklists;
		input.alias = limit('Alias', optionalText(form, 'alias', 640), 64);
		input.takesInquiries = form.get('takesInquiries') === 'on';
	}

	if (on.has('promoter')) input.promoter = parsePromoter(form);

	return input;
}

/** A saved profile as the profile form's values. */
export function profileFormValues(record: ProfileRecord): ProfileFormValues {
	return {
		...basicsToValues(record.basics),
		...performerToValues(record.performer ?? {}),
		...promoterToValues(record.promoter ?? {}),
		alias: record.alias,
		takesInquiries: record.takesInquiries === true
	};
}

/** A saved profile's text fields as its form has them, for a save that met a newer version (savePage). */
export function profileFieldValues(record: ProfileRecord): FieldValues {
	const { name, alias, bio, tagline, genres, city, region, country, travelNotes, highlights, lookingFor } =
		profileFormValues(record);

	const text = { name, alias, bio, tagline, genres, city, region, country, travelNotes, highlights, lookingFor };

	return Object.fromEntries(Object.entries(text).filter((entry): entry is [string, string] => entry[1] !== undefined));
}
