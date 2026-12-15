import { describe, expect, it } from 'internal.test';
import { artistViewOf, trackViewOf } from './supports';

const MBID = '89ad4ac3-39f7-470e-963a-56509c546377';

describe('trackViewOf', () => {
	it('should take the recording MBID or the ISRC from the id the track counts under', () => {
		const track = JSON.stringify({
			title: 'Tide',
			artist: 'Neon',
			isrc: 'DEABC2600001',
			artists: [{ artistName: 'Neon', artistMbId: MBID }]
		});

		expect(trackViewOf(`mbid:${MBID}`, track, 3)).toEqual({
			key: `mbid:${MBID}`,
			title: 'Tide',
			artist: 'Neon',
			artists: [{ name: 'Neon', mbid: MBID }],
			recordingMbId: MBID,
			isrc: 'DEABC2600001',
			supports: 3
		});
		expect(trackViewOf('isrc:GBXYZ2600002', track, 3)).toMatchObject({ isrc: 'GBXYZ2600002' });
	});
});

describe('artistViewOf', () => {
	it('should give an artist counted by name no MBID', () => {
		expect(artistViewOf({ id: 'name:neon', name: 'Neon', supports: 4, djCount: 2 })).toEqual({
			name: 'Neon',
			supports: 4,
			djCount: 2
		});
		expect(artistViewOf({ id: `mbid:${MBID}`, name: 'Neon', supports: 4, djCount: 2 })).toMatchObject({ mbid: MBID });
	});
});
