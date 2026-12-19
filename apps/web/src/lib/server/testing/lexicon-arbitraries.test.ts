import { isLexValue } from '@atproto/lex-data';
import { isValidRecordKey } from '@atproto/syntax';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { RecordValidationError, validateRecord } from '../atproto/lexicons';
import {
	anyRecord,
	breakable,
	nearlyValidRecord,
	RECORD_COLLECTIONS,
	recordKey,
	validRecord
} from './lexicon-arbitraries';

describe('lexicon arbitraries', () => {
	it('cover every record collection', () => {
		expect(RECORD_COLLECTIONS).toContain('computer.localnetwork.dj.set');
		expect(RECORD_COLLECTIONS).toContain('computer.localnetwork.theme');
		expect(RECORD_COLLECTIONS).toContain('app.bsky.actor.profile');
		expect(RECORD_COLLECTIONS).toContain('community.lexicon.calendar.event');
	});

	// About one nearly valid set in forty has 501 tracks, which came to 160 KB or more with every track in full (LOC-1341).
	it('keeps nearly valid sets small, one with a track too many included', () => {
		fc.assert(
			fc.property(nearlyValidRecord('computer.localnetwork.dj.set'), ({ record, path }) => {
				expect(JSON.stringify(record).length, `broken at ${path}`).toBeLessThan(32_000);
			}),
			{ numRuns: 200 }
		);
	});

	describe.each(RECORD_COLLECTIONS)('%s', (collection) => {
		it('makes records validateRecord accepts', () => {
			fc.assert(
				fc.property(validRecord(collection), (record) => {
					expect(validateRecord(collection, record)).toEqual(record);
				}),
				{ numRuns: 40 }
			);
		});

		it.skipIf(breakable(collection))('has no nearly valid records, as it takes any object as one', () => {
			expect(validateRecord(collection, { any: ['thing'] })).toMatchObject({ $type: collection });
			expect(() => nearlyValidRecord(collection)).toThrow('so none is nearly valid');
		});

		it.runIf(breakable(collection))('makes nearly valid records validateRecord refuses', () => {
			fc.assert(
				fc.property(nearlyValidRecord(collection), ({ record, path }) => {
					expect(() => validateRecord(collection, record), `broken at ${path}`).toThrow(RecordValidationError);
				}),
				{ numRuns: 40 }
			);
		});

		it('types any record as the collection, holding only data a repo can', () => {
			fc.assert(
				fc.property(anyRecord(collection), (record) => {
					expect(record.$type).toBe(collection);
					expect(isLexValue(record)).toBe(true);
				}),
				{ numRuns: 20 }
			);
		});

		it('makes record keys the lexicon allows', () => {
			fc.assert(
				fc.property(recordKey(collection), (rkey) => {
					expect(isValidRecordKey(rkey)).toBe(true);
				}),
				{ numRuns: 20 }
			);
		});
	});
});
