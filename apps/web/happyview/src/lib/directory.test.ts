// The functions that read the store run raw SQL for Postgres, which `hpy happyview test`'s SQLite can't, so the app's
// tests cover them (src/lib/server/happyview/directory.test.ts).
import { describe, expect, it } from 'internal.test';
import { atUris, inOrder, offset, pageSize } from './directory';

describe('pageSize', () => {
	it('should take the default when missing and clamp to 1 up to the most', () => {
		expect([pageSize(undefined, 24, 60), pageSize(0, 24, 60), pageSize(61, 24, 60), pageSize(10, 24, 60)]).toEqual([
			24, 1, 60, 10
		]);
	});
});

describe('offset', () => {
	it('should read a page cursor as a count above zero, and anything else as the start', () => {
		expect(['30', ' 7 ', '+2', '0', '-3', '2.5', 'x', '99999999999999999999', undefined].map(offset)).toEqual([
			30, 7, 2, 0, 0, 0, 0, 0, 0
		]);
	});
});

describe('inOrder', () => {
	it('should answer in the order asked for, each once, leaving out what was not found', () => {
		expect(
			inOrder(
				['b', 'x', 'a', 'b'],
				new Map([
					['a', 1],
					['b', 2]
				])
			)
		).toEqual([2, 1]);
	});
});

describe('atUris', () => {
	it('should match each whole at:// URI by its parts and nothing for the rest', () => {
		expect(atUris(['at://did:plc:a/computer.localnetwork.dj.set/3k', 'at://did:plc:a/c'], 's.')).toEqual({
			clause: '((s.did = ? AND s.collection = ? AND s.rkey = ?))',
			values: ['did:plc:a', 'computer.localnetwork.dj.set', '3k']
		});
		expect(atUris(['nope'], '').clause).toBe('(false)');
	});
});
