import { describe, expect, it } from 'internal.test';
import { rootDid } from './env';

describe('rootDid', () => {
	it('should read ROOT_DID', () => {
		expect(rootDid({ ROOT_DID: 'did:plc:root' })).toBe('did:plc:root');
	});

	it('should fail when ROOT_DID is unset', () => {
		expect(() => rootDid({})).toThrow('ROOT_DID is not set');
	});
});
