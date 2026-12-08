import { describe, expect, it } from 'internal.test';
import { keepProfile } from './bsky-profile';

describe('keepProfile', () => {
	it("should keep any account's profile at the key self as written", () => {
		expect(keepProfile({ rkey: 'self' })).toBe(true);
	});

	it('should skip a profile at any other key', () => {
		expect(keepProfile({ rkey: 'other' })).toBeNull();
	});
});
