import { describe, expect, it } from 'vitest';
import { AVATAR_TYPES, imageResponse } from './images';
import { silentLogger } from './logger';

describe('imageResponse', () => {
	it('serves an image to save as a download, its type in lower case', () => {
		const response = imageResponse(new Uint8Array([1]), 'IMAGE/PNG', AVATAR_TYPES, {
			cacheControl: 'no-store',
			download: true,
			log: silentLogger
		});

		expect(response.headers.get('content-disposition')).toBe('attachment');
		expect(response.headers.get('content-type')).toBe('image/png');
	});
});
