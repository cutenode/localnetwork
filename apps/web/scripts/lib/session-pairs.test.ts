import { describe, expect, it } from 'vitest';
import { sessionPairs } from './session-pairs.ts';

describe('sessionPairs', () => {
	it.each([
		['neon.test:abcd-efgh', 'neon.test', 'abcd-efgh'],
		['neon.test:ab:cd', 'neon.test', 'ab:cd'],
		['did:plc:neon:abcd-efgh', 'did:plc:neon', 'abcd-efgh'],
		['did:web:neon.test:ab:cd', 'did:web:neon.test', 'ab:cd']
	])('reads %s', (pair, identifier, password) => {
		expect(sessionPairs(`${pair},`)).toEqual([{ identifier, password }]);
	});

	it('reads several, and none of nothing', () => {
		expect(sessionPairs('a.test:one,did:plc:b:two').map(({ identifier }) => identifier)).toEqual([
			'a.test',
			'did:plc:b'
		]);
		expect(sessionPairs('')).toEqual([]);
	});

	it.each(['neon.test', 'neon.test:', ':secret', 'did:plc:neon'])('refuses %s without repeating it', (pair) => {
		expect(() => sessionPairs(pair)).toThrow('Write each account as handle:password or did:password');
	});
});
