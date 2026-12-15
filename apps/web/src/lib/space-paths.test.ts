import { describe, expect, it } from 'vitest';
import { eventPagePath, nameSlug, spacePagePath } from './space-paths.ts';

describe('nameSlug', () => {
	it('keeps letters and numbers from any script, in lower case, with dashes between words', () => {
		expect(nameSlug('Москва Клуб')).toBe('москва-клуб');
		expect(nameSlug('Ελλάδα 2026')).toBe('ελλάδα-2026');
		expect(nameSlug('東京')).toBe('東京');
		expect(nameSlug('서울 클럽')).toBe('서울-클럽');
		expect(nameSlug('نادي الليل')).toBe('نادي-الليل');
		expect(nameSlug('मुंबई')).toBe('मुंबई');
	});

	it('keeps the marks that make a different letter outside Latin, and drops Latin accents', () => {
		expect(nameSlug('Тайный')).toBe('тайный');
		expect(nameSlug('ガガ')).toBe('ガガ');
		expect(nameSlug('İstanbul Straße')).toBe('istanbul-straße');
		expect(nameSlug('Ñoño & Friends!')).toBe('nono-and-friends');
	});

	it('mixes scripts in one name', () => {
		expect(nameSlug('Club 東京 Nights')).toBe('club-東京-nights');
		expect(nameSlug('ＤＪ Ｋｏｊｉ × Мир')).toBe('dj-koji-мир');
	});

	it('cuts at 48 characters without splitting one, and drops a dash left at the end', () => {
		expect(nameSlug('𠀋'.repeat(50))).toBe('𠀋'.repeat(48));
		expect(nameSlug(`${'東'.repeat(47)} 京`)).toBe('東'.repeat(47));
	});

	it('drops dashes at either end, and is empty when nothing is left', () => {
		expect(nameSlug('★ Москва ★')).toBe('москва');
		expect(nameSlug('!! ★ ??')).toBe('');
	});
});

describe('spacePagePath', () => {
	it('puts the key first and the name after it, as an address part', () => {
		expect(spacePagePath('venue', '3lbx2kz', 'Panorama Bar')).toBe('/venue/3lbx2kz/panorama-bar');
		expect(spacePagePath('party', '3lbx2kz', 'Ñoño & Friends!')).toBe('/party/3lbx2kz/nono-and-friends');
		expect(spacePagePath('act', '3lbx2kz', 'X')).toBe('/act/3lbx2kz/x');
	});

	it('percent-encodes a name in another script, as a request for it arrives', () => {
		expect(spacePagePath('venue', '3lbx2kz', '東京')).toBe('/venue/3lbx2kz/%E6%9D%B1%E4%BA%AC');
		expect(spacePagePath('venue', '3lbx2kz', '東京')).toBe(new URL('https://x.test/venue/3lbx2kz/東京').pathname);
	});

	it('leaves just the key when the name has nothing to keep', () => {
		expect(spacePagePath('act', '3lbx2kz', '!!')).toBe('/act/3lbx2kz');
	});

	it("leaves just the key for a name that reads as where a party's next event is made", () => {
		expect(spacePagePath('party', '3lbx2kz', 'New')).toBe('/party/3lbx2kz');
		expect(spacePagePath('party', '3lbx2kz', 'New Moon')).toBe('/party/3lbx2kz/new-moon');
	});
});

describe('eventPagePath', () => {
	it("puts the event's key under its party's, then its name", () => {
		expect(eventPagePath('3lbx2kz', '3mabcdefghijk', 'Winter Opening')).toBe(
			'/party/3lbx2kz/3mabcdefghijk/winter-opening'
		);
		expect(eventPagePath('3lbx2kz', '3mabcdefghijk', 'Зимнее открытие')).toBe(
			'/party/3lbx2kz/3mabcdefghijk/%D0%B7%D0%B8%D0%BC%D0%BD%D0%B5%D0%B5-%D0%BE%D1%82%D0%BA%D1%80%D1%8B%D1%82%D0%B8%D0%B5'
		);
		expect(eventPagePath('3lbx2kz', '3mabcdefghijk', '!!')).toBe('/party/3lbx2kz/3mabcdefghijk');
	});
});
