import { expect, it } from 'vitest';
import { feeRows, formValues } from './form-values';

/** A form posting `entries` in order, a Blob value as a file input does. */
function form(entries: [string, string | Blob][]): FormData {
	const data = new FormData();

	for (const [key, value] of entries) data.append(key, value);

	return data;
}

const file = new Blob(['portrait'], { type: 'image/png' });

it('leaves a file input out of the values, and reads one among repeated rows as empty', () => {
	const values = formValues(
		form([
			['name', 'Neon'],
			['avatar', file],
			['linkUrl', 'soundcloud.com/neon'],
			['linkUrl', file]
		])
	);

	expect(values).not.toHaveProperty('avatar');
	expect(values.links).toEqual([{ kind: 'other', url: 'soundcloud.com/neon' }]);
});

it('echoes a mix row whole: its title, tracklist and set, and each row missing a later field as empty', () => {
	const values = formValues(
		form([
			['mixUrl', 'mixcloud.com/neon/one'],
			['mixUrl', 'mixcloud.com/neon/two'],
			['mixTitle', 'One'],
			['mixTracklistCid', 'bafytracklist'],
			['mixSet', 'at://did:plc:dj/computer.localnetwork.set/one bafyset']
		])
	);

	expect(values.mixes).toEqual([
		{
			title: 'One',
			url: 'mixcloud.com/neon/one',
			tracklist: { $type: 'blob', ref: { $link: 'bafytracklist' }, mimeType: 'application/json', size: 0 },
			set: { uri: 'at://did:plc:dj/computer.localnetwork.set/one', cid: 'bafyset' }
		},
		{ title: '', url: 'mixcloud.com/neon/two' }
	]);
});

it('pads a fee or city row a field is missing from', () => {
	const posted = form([
		['feeLabel', ' Club nights '],
		['feeLabel', 'Festivals'],
		['feeTier', 'established'],
		['bookCity', 'Leipzig'],
		['bookCity', 'Halle']
	]);

	expect(feeRows(posted)).toEqual([
		{ label: 'Club nights', tier: 'established', currency: '', minAmount: '', maxAmount: '' },
		{ label: 'Festivals', tier: '', currency: '', minAmount: '', maxAmount: '' }
	]);
	expect(formValues(posted).cities).toEqual([
		{ city: 'Leipzig', region: '', country: '' },
		{ city: 'Halle', region: '', country: '' }
	]);
});
