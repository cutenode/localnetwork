import { describe, expect, it } from 'internal.test';
import { skipOnError } from './skip';

const URI = 'at://did:plc:fan/app.bsky.graph.follow/3kfollow';

describe('skipOnError', () => {
	it('should answer with what the script decided', async () => {
		// Act
		const outcome = await skipOnError(URI, () => ({ subject: 'did:plc:friend' }));

		// Assert
		expect(outcome).toEqual({ subject: 'did:plc:friend' });
	});

	it('should skip the record when the script throws', async () => {
		// Act
		const outcome = await skipOnError(URI, () => {
			throw new Error('ROOT_DID is not set');
		});

		// Assert
		expect(outcome).toBeNull();
	});

	it('should skip the record when a read the script waits on fails', async () => {
		// Act
		const outcome = await skipOnError(URI, () => Promise.reject(new Error('STORAGE_UNAVAILABLE')));

		// Assert
		expect(outcome).toBeNull();
	});
});
