import { describe, expect, it } from 'vitest';
import { UserError } from '../core';
import { feeRows, parseBookingDetailsForm } from './booking-details';

const FEES = [{ tier: 'emerging' }, { tier: 'established', label: 'Festivals' }];

const formOf = (entries: [string, string][]) => {
	const form = new FormData();

	for (const [name, value] of entries) form.append(name, value);

	return form;
};

/** The form with each fee row's currency, lowest and highest amount, in the public fee levels' order. */
const withFees = (rows: [string, string, string][], rest: [string, string][] = []) =>
	formOf([
		...rows.flatMap(([currency, min, max]): [string, string][] => [
			['feeCurrency', currency],
			['feeMin', min],
			['feeMax', max]
		]),
		...rest
	]);

describe('parseBookingDetailsForm', () => {
	it('keeps what was filled in, with each fee level that has an amount, by its tier and label', () => {
		const form = withFees(
			[
				['', '', ''],
				['eur', '800', '1200']
			],
			[
				['bookingEmail', ' book@neon.test '],
				['rateNotes', 'Travel on top']
			]
		);

		expect(parseBookingDetailsForm(form, FEES)).toEqual({
			bookingEmail: 'book@neon.test',
			rateNotes: 'Travel on top',
			fees: [{ tier: 'established', label: 'Festivals', currency: 'EUR', minAmount: 800, maxAmount: 1200 }]
		});
	});

	it('keeps the phone, tech rider and hospitality, and reads a fee row sent as a file as empty', () => {
		const form = formOf([
			['bookingPhone', '+49 30 1234'],
			['techRider', 'Two CDJs'],
			['hospitality', 'Water'],
			['feeMin', '400']
		]);

		form.append('feeCurrency', new File(['EUR'], 'currency.txt'));

		expect(() => parseBookingDetailsForm(form, FEES)).toThrow(new UserError('Pick a currency for that fee'));
		form.delete('feeMin');
		expect(parseBookingDetailsForm(form, FEES)).toEqual({
			bookingPhone: '+49 30 1234',
			techRider: 'Two CDJs',
			hospitality: 'Water'
		});
	});

	it('saves nothing for an empty form', () => {
		expect(parseBookingDetailsForm(withFees([['', '', '']]), FEES)).toEqual({});
	});

	it.each([
		['an amount without a currency', withFees([['', '400', '']]), 'Pick a currency for that fee'],
		[
			'a lowest amount over the highest',
			withFees([['EUR', '900', '500']]),
			'The lowest amount for that fee is more than the highest'
		],
		[
			'a currency that is no code',
			withFees([['euro', '400', '']]),
			'Use a three-letter currency code (like USD, EUR, or GBP)'
		],
		[
			'an email that is no address',
			formOf([['bookingEmail', 'neon at home']]),
			'Enter an email address like name@example.com'
		]
	])('refuses %s', (_, form, message) => {
		expect(() => parseBookingDetailsForm(form, FEES)).toThrow(new UserError(message));
	});
});

describe('feeRows', () => {
	it("fills each public fee level's row from the amount on file with its tier and label", () => {
		expect(feeRows(FEES, [{ tier: 'established', label: 'Festivals', currency: 'EUR', minAmount: 800 }])).toEqual([
			{ tier: 'emerging', currency: '', min: '', max: '' },
			{ tier: 'established', label: 'Festivals', currency: 'EUR', min: '800', max: '' }
		]);
	});

	it('matches an amount without a label to the fee level without one', () => {
		expect(feeRows(FEES, [{ tier: 'emerging', currency: 'GBP', maxAmount: 300 }])).toEqual([
			{ tier: 'emerging', currency: 'GBP', min: '', max: '300' },
			{ tier: 'established', label: 'Festivals', currency: '', min: '', max: '' }
		]);
	});
});
