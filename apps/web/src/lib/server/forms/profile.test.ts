import { describe, expect, it } from 'vitest';
import { parseProfileForm, profileFieldValues, profileFormValues, sectionsOf } from './profile';
import { ADDRESS } from '#lib/places.ts';

function form(entries: [string, string][]): FormData {
	const data = new FormData();

	for (const [key, value] of entries) data.append(key, value);

	return data;
}

const basics: [string, string][] = [
	['name', 'Neon'],
	['pronouns', 'they/them'],
	['linkKind', 'soundcloud'],
	['linkUrl', 'soundcloud.com/neon']
];

const performer: [string, string][] = [
	['tagline', 'Hypnotic techno'],
	['genres', 'Techno'],
	['setTypes', 'closing'],
	['feeTier', 'emerging']
];

const promoter: [string, string][] = [
	['bookCity', 'Leipzig'],
	['bookRegion', ''],
	['bookCountry', 'de'],
	['bookCity', ''],
	['bookRegion', ''],
	['bookCountry', '']
];

describe('parseProfileForm', () => {
	it('keeps the basics, a place only when one is given, and only the sections that are on', async () => {
		const input = await parseProfileForm(
			form([...basics, ...performer, ...promoter, ['section', 'promoter']]),
			undefined
		);

		expect(input).toEqual({
			basics: {
				name: 'Neon',
				links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/neon' }]
			},
			avatar: 'keep',
			promoter: { cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] }
		});
	});

	it('stores none of the coordinates the form posts, for the home city or a city booked in', async () => {
		const posted: [string, string][] = [
			...basics,
			...promoter,
			['section', 'promoter'],
			['city', 'Berlin'],
			['country', 'de'],
			['latE6', '52520000'],
			['lngE6', '13405000'],
			['bookLatE6', '51340000'],
			['bookLngE6', '12370000']
		];

		const input = await parseProfileForm(form(posted), undefined);

		expect(input.basics.location).toEqual({ $type: ADDRESS, locality: 'Berlin', country: 'DE' });
		expect(input.promoter).toEqual({ cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] });
	});

	it("keeps the pronouns the profile had, since they're set on Bluesky, whatever the form posts", async () => {
		const previous = { basics: { name: 'Neon', pronouns: 'she/her' }, createdAt: '', updatedAt: '' };

		expect((await parseProfileForm(form(basics), previous)).basics.pronouns).toBe('she/her');
		expect((await parseProfileForm(form(basics), undefined)).basics).not.toHaveProperty('pronouns');
	});

	it('reads the performer section with genres optional, and an empty section as on', async () => {
		const input = await parseProfileForm(
			form([...basics, ...performer, ['section', 'performer'], ['city', 'Berlin'], ['country', 'de']]),
			undefined
		);

		expect(input.basics.location).toEqual({ $type: ADDRESS, locality: 'Berlin', country: 'DE' });
		expect(input.performer).toEqual({
			tagline: 'Hypnotic techno',
			genres: ['techno'],
			setTypes: ['closing'],
			fees: [{ tier: 'emerging' }]
		});
		expect(
			(
				await parseProfileForm(
					form([
						['name', 'Neon'],
						['section', 'performer']
					]),
					undefined
				)
			).performer
		).toEqual({});
	});

	it('reads Take inquiries only with the performer section on', async () => {
		const parsed = async (...fields: [string, string][]) =>
			(await parseProfileForm(form([['name', 'Neon'], ...fields]), undefined)).takesInquiries;

		expect(await parsed(['section', 'performer'], ['takesInquiries', 'on'])).toBe(true);
		expect(await parsed(['section', 'performer'])).toBe(false);
		expect(await parsed(['takesInquiries', 'on'])).toBeUndefined();
	});

	it('reads the alias only with the performer section on, and only up to 64 characters', async () => {
		const parsed = async (...fields: [string, string][]) =>
			(await parseProfileForm(form([['name', 'Neon'], ...fields]), undefined)).alias;

		expect(await parsed(['section', 'performer'], ['alias', ' Nightshift '])).toBe('Nightshift');
		expect(await parsed(['section', 'performer'], ['alias', ''])).toBeUndefined();
		expect(await parsed(['alias', 'Nightshift'])).toBeUndefined();
		await expect(parsed(['section', 'performer'], ['alias', 'x'.repeat(65)])).rejects.toThrow(
			'Alias can be at most 64 characters'
		);
	});

	it('says what to fix', async () => {
		await expect(parseProfileForm(form([['name', '']]), undefined)).rejects.toThrow('Add your name');
		await expect(
			parseProfileForm(
				form([
					['name', 'Neon'],
					['country', 'DE']
				]),
				undefined
			)
		).rejects.toThrow("Add the city you're based in, or clear the place");
		await expect(
			parseProfileForm(
				form([
					['name', 'Neon'],
					['section', 'promoter'],
					['bookCity', 'Leipzig'],
					['bookCountry', 'Saxony']
				]),
				undefined
			)
		).rejects.toThrow('Use a two-letter country code for Leipzig');
		await expect(
			parseProfileForm(
				form([
					['name', 'Neon'],
					['section', 'promoter'],
					['bookCountry', 'DE']
				]),
				undefined
			)
		).rejects.toThrow('Name each city you book in, or clear its row');
	});

	it('removes the avatar only when asked, and lists each city once', async () => {
		const input = await parseProfileForm(
			form([
				['name', 'Neon'],
				['removeAvatar', 'on'],
				['section', 'promoter'],
				['bookCity', 'Leipzig'],
				['bookCountry', 'DE'],
				['bookCity', 'leipzig'],
				['bookCountry', 'DE']
			]),
			undefined
		);

		expect(input.avatar).toBe('remove');
		expect(input.promoter).toEqual({ cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] });
	});

	it('takes a new avatar over removing the old one', async () => {
		const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])], 'a.png', {
			type: 'image/png'
		});

		const data = form([
			['name', 'Neon'],
			['removeAvatar', 'on']
		]);

		data.append('avatar', png);

		expect((await parseProfileForm(data, undefined)).avatar).toMatchObject({ upload: { mimeType: 'image/png' } });
	});
});

describe('profileFormValues and sectionsOf', () => {
	it('fill the form back in from a saved profile, and say which sections are on', () => {
		const record = {
			basics: { name: 'Neon', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } },
			performer: { genres: ['techno', 'dub techno'], highlights: ['Tresor', 'Panorama Bar'] },
			promoter: { cities: [{ $type: ADDRESS, locality: 'Leipzig', region: 'Saxony', country: 'DE' }] },
			createdAt: '2026-10-30T00:00:00.000Z',
			updatedAt: '2026-10-30T00:00:00.000Z'
		};

		expect(profileFormValues(record)).toMatchObject({
			name: 'Neon',
			city: 'Berlin',
			genres: 'techno, dub techno',
			highlights: 'Tresor\nPanorama Bar',
			cities: [{ city: 'Leipzig', region: 'Saxony', country: 'DE' }]
		});
		expect(profileFormValues(record).takesInquiries).toBe(false);
		expect(profileFormValues({ ...record, takesInquiries: true }).takesInquiries).toBe(true);
		expect(profileFormValues({ ...record, alias: 'Nightshift' }).alias).toBe('Nightshift');
		expect(profileFieldValues({ ...record, alias: 'Nightshift' })).toMatchObject({ name: 'Neon', alias: 'Nightshift' });
		expect(sectionsOf(record)).toEqual({ performer: true, promoter: true });
		expect(sectionsOf({ ...record, performer: undefined, promoter: undefined })).toEqual({
			performer: false,
			promoter: false
		});
	});

	it('leave the section fields empty for a profile with only the basics', () => {
		expect(
			profileFormValues({
				basics: { name: 'Neon' },
				createdAt: '2026-10-30T00:00:00.000Z',
				updatedAt: '2026-10-30T00:00:00.000Z'
			})
		).toMatchObject({ name: 'Neon', genres: '', mixes: [], cities: [] });
	});
});
