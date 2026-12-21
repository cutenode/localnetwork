import { describe, expect, it } from 'vitest';
import { parsePartyForm, partyValues } from './party';
import { ADDRESS } from '#lib/places.ts';

describe('partyValues', () => {
	it("gives a party's page as its form's text, empty for what it hasn't got", () => {
		expect(partyValues({ name: 'Night Shift' })).toEqual({
			name: 'Night Shift',
			bio: '',
			city: '',
			region: '',
			country: ''
		});
		expect(
			partyValues({
				name: 'Night Shift',
				bio: 'Techno',
				location: { $type: ADDRESS, locality: 'Berlin', region: 'Berlin', country: 'DE' }
			})
		).toEqual({ name: 'Night Shift', bio: 'Techno', city: 'Berlin', region: 'Berlin', country: 'DE' });
	});
});

describe('parsePartyForm', () => {
	const formOf = (entries: [string, string][]) => {
		const form = new FormData();

		for (const [name, value] of entries) form.append(name, value);

		return form;
	};

	it('reads the card colors the owner picked, and none otherwise', async () => {
		const named: [string, string][] = [['name', 'Night Shift']];

		const picked = await parsePartyForm(
			formOf([...named, ['cardColors', 'own'], ['cardBackground', '#14213d'], ['cardAccent', '#fca311']])
		);

		expect(picked.cardColors).toEqual({ background: '#14213d', accent: '#fca311' });
		expect(await parsePartyForm(formOf(named))).not.toHaveProperty('cardColors');
	});
});
