import { afterEach, describe, expect, it } from 'internal.test';
import { atUris, byCreated, inOrder, offset, pageSize, type ProjectView, rootProjects } from './directory';
import { publish, removeProjects } from './query-testing';
import { ROOT } from './record-testing';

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
		expect(atUris(['at://did:plc:a/computer.localnetwork.project/3k', 'at://did:plc:a/c'], 's.')).toEqual({
			clause: '((s.did = ? AND s.collection = ? AND s.rkey = ?))',
			values: ['did:plc:a', 'computer.localnetwork.project', '3k']
		});
		expect(atUris(['nope'], '').clause).toBe('(false)');
	});
});

describe('byCreated', () => {
	it('should sort newest or oldest first, then by URI', () => {
		const projects = [
			view('at://r/p/b', '2026-01-01'),
			view('at://r/p/a', '2026-01-01'),
			view('at://r/p/d', '2026-02-01')
		];

		expect([...projects].sort(byCreated('newest')).map((project) => project.uri)).toEqual([
			'at://r/p/d',
			'at://r/p/a',
			'at://r/p/b'
		]);
		expect([...projects].sort(byCreated('oldest')).map((project) => project.uri)).toEqual([
			'at://r/p/a',
			'at://r/p/b',
			'at://r/p/d'
		]);
	});
});

describe('rootProjects', () => {
	afterEach(removeProjects);

	it("should read every page of the root's projects that match", async () => {
		// Arrange
		for (let n = 0; n < 101; n++) await publish(`3lbx2kq7${String(n).padStart(3, '0')}c`);
		await publish('3lbx2kq7zzz2c', {}, { status: 'hidden' });

		// Act
		const active = await rootProjects(ROOT, 'status', 'active');

		// Assert
		expect(active.length).toBe(101);
	});
});

// Helpers

/** A project view with only what sorting reads. */
function view(uri: string, createdAt: string): ProjectView {
	// SAFETY: byCreated reads only the URI and createdAt.
	return { uri, cid: '', record: { createdAt } as ProjectView['record'] };
}
