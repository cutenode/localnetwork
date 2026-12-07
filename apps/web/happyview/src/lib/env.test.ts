import { describe, expect, it } from 'internal.test';
import { rootDid, userinputSpace } from './env';

describe('rootDid', () => {
	it('should read ROOT_DID', () => {
		expect(rootDid({ ROOT_DID: 'did:plc:root' })).toBe('did:plc:root');
	});

	it('should fail when ROOT_DID is unset', () => {
		expect(() => rootDid({})).toThrow('ROOT_DID is not set');
	});
});

describe('userinputSpace', () => {
	it('should read USERINPUT_SPACE', () => {
		const space = 'at://did:plc:userinput/app.userinput.space/3kspace';

		expect(userinputSpace({ USERINPUT_SPACE: space })).toBe(space);
	});

	it('should fail when USERINPUT_SPACE is unset', () => {
		expect(() => userinputSpace({ ROOT_DID: 'did:plc:root' })).toThrow('USERINPUT_SPACE is not set');
	});
});
