import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import cases from '../../../../crates/loclib-model/src/identity/cases.json' with { type: 'json' };
import { normalizeName, trackKey } from './track-identity.ts';

describe('trackKey', () => {
	it.each(cases)('should key as locallibrary does when $why', (c) => {
		// Arrange
		const track = {
			recordingMbId: c.recordingMbId,
			isrc: c.isrc,
			artists: c.artists,
			trackName: c.title,
			trackDiscriminant: c.discriminant
		};

		// Act
		const key = trackKey(track);

		// Assert
		expect(key ?? null).toBe(c.key);
	});

	it('should never let the artists’ order change a key', async () => {
		await fc.assert(
			fc.property(fc.array(fc.string()), fc.string(), (artists, trackName) => {
				// Arrange
				const reversed = artists.toReversed();

				// Act
				const [key, again] = [trackKey({ artists, trackName }), trackKey({ artists: reversed, trackName })];

				// Assert
				expect(again).toBe(key);
			})
		);
	});

	it('should always put a recording ID before an ISRC and the names', async () => {
		await fc.assert(
			fc.property(fc.uuid(), fc.string(), fc.array(fc.string()), fc.string(), (id, isrc, artists, trackName) => {
				// Act
				const key = trackKey({ recordingMbId: `mbid:${id}`, isrc, artists, trackName });

				// Assert
				expect(key).toBe(`mbid:${id.toLowerCase()}`);
			})
		);
	});
});

describe('normalizeName', () => {
	it('should never leave accents, capitals or doubled spaces', async () => {
		await fc.assert(
			fc.property(fc.string({ unit: 'grapheme' }), (name) => {
				// Act
				const normalized = normalizeName(name);

				// Assert
				expect(normalized).toBe(normalized.toLowerCase());
				expect(normalized).not.toMatch(/[̀-ͯ]|\s\s|^\s|\s$/u);
			})
		);
	});
});
