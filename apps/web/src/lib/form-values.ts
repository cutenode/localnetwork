import type { FeeFormRow } from './types';

// The profile and page forms' repeated fields, read back from their FormData.

/** Each value of a repeated field, as text: a file input reads as empty. */
export const strings = (form: FormData, field: string) =>
	form.getAll(field).map((value) => (value instanceof File ? '' : value));

/** The form's fee rows, trimmed. Each row posts one of each field. */
export function feeRows(form: FormData): FeeFormRow[] {
	const fields = ['feeLabel', 'feeTier'].map((field) => strings(form, field).map((value) => value.trim()));
	const [labels, tiers] = fields;

	return Array.from({ length: Math.max(...fields.map((values) => values.length)) }, (_, row) => ({
		label: labels[row] ?? '',
		tier: tiers[row] ?? ''
	}));
}
