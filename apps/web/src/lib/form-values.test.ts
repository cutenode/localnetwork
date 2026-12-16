import { expect, it } from 'vitest';
import { feeRows } from './form-values';

/** A form posting `entries` in order. */
function form(entries: [string, string][]): FormData {
	const data = new FormData();

	for (const [key, value] of entries) data.append(key, value);

	return data;
}

it('pads a fee row a field is missing from', () => {
	const posted = form([
		['feeLabel', ' Club nights '],
		['feeLabel', 'Festivals'],
		['feeTier', 'established']
	]);

	expect(feeRows(posted)).toEqual([
		{ label: 'Club nights', tier: 'established' },
		{ label: 'Festivals', tier: '' }
	]);
});
