import { describe, expect, it } from 'vitest';
import { FieldError } from '../core';
import { parseCardColors } from './card-colors';
import { parsePerformer, performerToValues } from './sections';

function form(entries: [string, string][]): FormData {
	const data = new FormData();

	for (const [key, value] of entries) data.append(key, value);

	return data;
}

const own: [string, string][] = [
	['cardColors', 'own'],
	['cardBackground', '#1A2B3C'],
	['cardAccent', '#ff8800']
];

describe('parseCardColors', () => {
	it('leaves the colors to the name unless the owner picked their own', () => {
		expect(parseCardColors(form([]))).toBeUndefined();
		expect(parseCardColors(form([...own.slice(1), ['cardColors', '']]))).toBeUndefined();
	});

	it('reads the picked pair as lowercase #rrggbb', () => {
		expect(parseCardColors(form(own))).toEqual({ background: '#1a2b3c', accent: '#ff8800' });
	});

	it('refuses a color that is not #rrggbb, on its row', () => {
		const rows = form([
			['mixCardColors', ''],
			['mixCardBackground', '#000000'],
			['mixCardAccent', '#000000'],
			['mixCardColors', 'own'],
			['mixCardBackground', 'red'],
			['mixCardAccent', '#ffffff']
		]);

		expect(parseCardColors(rows, 'mixCard', 0)).toBeUndefined();
		expect(() => parseCardColors(rows, 'mixCard', 1)).toThrow(
			expect.objectContaining({ field: 'mixCardBackground', row: 1 })
		);
		expect(() => parseCardColors(form([['cardColors', 'own']]))).toThrow(FieldError);
	});
});

describe('a performer section with card colors', () => {
	it('keeps the performer and each mix their own colors, and shows them in the form again', () => {
		const performer = parsePerformer(
			form([
				...own,
				['mixTitle', 'Late Room'],
				['mixUrl', 'https://soundcloud.com/a/late'],
				['mixCardColors', 'own'],
				['mixCardBackground', '#102030'],
				['mixCardAccent', '#40c0ff'],
				['mixTitle', 'Warm Up'],
				['mixUrl', 'https://soundcloud.com/a/warm'],
				['mixCardColors', ''],
				['mixCardBackground', '#000000'],
				['mixCardAccent', '#000000']
			])
		);

		expect(performer.cardColors).toEqual({ background: '#1a2b3c', accent: '#ff8800' });
		expect(performer.mixes).toEqual([
			{
				title: 'Late Room',
				url: 'https://soundcloud.com/a/late',
				cardColors: { background: '#102030', accent: '#40c0ff' }
			},
			{ title: 'Warm Up', url: 'https://soundcloud.com/a/warm' }
		]);
		expect(performerToValues(performer).cardColors).toEqual(performer.cardColors);
	});

	it('has no colors when none were picked', () => {
		expect(parsePerformer(form([]))).not.toHaveProperty('cardColors');
	});
});
