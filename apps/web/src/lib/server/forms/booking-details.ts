import type { BookingDetails, Fee, FeeAmount } from '#lib/types.ts';
import { UserError } from '../core';
import { currencyCode, limit, optionalText, wholeNumber } from '../http';

/** The most a fee amount can be, in whole currency units. */
const MAX_AMOUNT = 100_000_000;

/** A form value's repeated rows, as strings, in order: the empty ones kept, so rows line up by index. */
const rows = (form: FormData, name: string) =>
	form.getAll(name).map((value) => (value instanceof File ? '' : value.trim()));

/**
 * The booking details form as what's saved: the contact and notes, and for each of the performer's public fee levels
 * (`fees`, in their order) what it costs, left out when its row is empty. A row with an amount needs its currency.
 */
export function parseBookingDetailsForm(form: FormData, fees: Fee[]): BookingDetails {
	const [currencies, mins, maxes] = [rows(form, 'feeCurrency'), rows(form, 'feeMin'), rows(form, 'feeMax')];

	const amounts = fees.flatMap((fee, index): FeeAmount[] => {
		const currency = currencyCode(currencies[index] ?? '');
		const minAmount = wholeNumber(mins[index] ?? '', 'The lowest amount', 0, MAX_AMOUNT);
		const maxAmount = wholeNumber(maxes[index] ?? '', 'The highest amount', 0, MAX_AMOUNT);

		if (minAmount === undefined && maxAmount === undefined) return [];

		if (!currency) throw new UserError(`Pick a currency for ${fee.label ?? 'that fee'}`);

		if (minAmount !== undefined && maxAmount !== undefined && minAmount > maxAmount)
			throw new UserError(`The lowest amount for ${fee.label ?? 'that fee'} is more than the highest`);

		return [
			{
				tier: fee.tier,
				...(fee.label && { label: fee.label }),
				currency,
				...(minAmount !== undefined && { minAmount }),
				...(maxAmount !== undefined && { maxAmount })
			}
		];
	});

	const bookingEmail = optionalText(form, 'bookingEmail', 320);
	const bookingPhone = optionalText(form, 'bookingPhone', 64);
	const rateNotes = limit('Rates', optionalText(form, 'rateNotes', 10_000), 1000);
	const techRider = limit('Tech rider', optionalText(form, 'techRider', 20_000), 2000);
	const hospitality = limit('Hospitality', optionalText(form, 'hospitality', 10_000), 1000);

	if (bookingEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(bookingEmail))
		throw new UserError('Enter an email address like name@example.com');

	// The record keeps only what's filled in.
	return {
		...(bookingEmail && { bookingEmail }),
		...(bookingPhone && { bookingPhone }),
		...(rateNotes && { rateNotes }),
		...(techRider && { techRider }),
		...(hospitality && { hospitality }),
		...(amounts.length > 0 && { fees: amounts })
	};
}

/** What the form's inputs hold for each public fee level: its amount on file, matched by tier and label. */
export function feeRows(fees: Fee[], amounts: FeeAmount[] = []) {
	return fees.map((fee) => {
		const amount = amounts.find((entry) => entry.tier === fee.tier && (entry.label ?? '') === (fee.label ?? ''));

		return {
			...fee,
			currency: amount?.currency ?? '',
			min: amount?.minAmount?.toString() ?? '',
			max: amount?.maxAmount?.toString() ?? ''
		};
	});
}
