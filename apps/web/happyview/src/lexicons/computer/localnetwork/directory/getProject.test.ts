// The lookups only: `counts` reads Postgres SQL, which the SQLite test store can't run, so the Docker integration
// project covers it.
import { afterEach, describe, expect, it, test } from 'internal.test';
import { publish, removeProjects } from '../../../../lib/query-testing';
import { deliver, ROOT } from '../../../../lib/record-testing';

const QUERY = 'computer.localnetwork.directory.getProject';

const PROFILE = 'computer.localnetwork.profile';

describe(QUERY, () => {
	afterEach(removeProjects);

	it("should find one of the root's projects by URI, in any status", async () => {
		// Arrange
		const uri = await publish('3lbx2kq7aaa2c', { name: 'Neon Tide' }, { status: 'hidden' });

		// Act
		const response = await test.query(QUERY, { uri });

		// Assert
		expect(response).toMatchObject({ status: 200, body: { project: { uri, record: { status: 'hidden' } } } });
	});

	it('should find the oldest project by slug when the slug repeats', async () => {
		// Arrange
		await publish('3lbx2kq7aaa2c', { name: 'Later' }, { slug: 'echo', createdAt: '2026-02-01T00:00:00.000Z' });
		await publish('3lbx2kq7bbb2c', { name: 'First' }, { slug: 'echo', createdAt: '2026-01-01T00:00:00.000Z' });
		await publish('3lbx2kq7ccc2c', { name: 'Other' }, { slug: 'other', createdAt: '2025-01-01T00:00:00.000Z' });

		// Act
		const response = await test.query(QUERY, { slug: 'echo' });

		// Assert
		expect(response.body).toMatchObject({ project: { record: { profile: { name: 'First' } } } });
	});

	it('should take the lower URI when two projects with one slug were created together', async () => {
		// Arrange
		await publish('3lbx2kq7bbb2c', { name: 'Second' }, { slug: 'echo' });
		await publish('3lbx2kq7aaa2c', { name: 'First' }, { slug: 'echo' });

		// Act
		const response = await test.query(QUERY, { slug: 'echo' });

		// Assert
		expect(response.body).toMatchObject({ project: { record: { profile: { name: 'First' } } } });
	});

	it('should answer with an empty object when nothing matches', async () => {
		// Arrange
		await publish('3lbx2kq7aaa2c', {}, { slug: 'echo' });

		// Act
		const responses = [await test.query(QUERY, { slug: 'nope' }), await test.query(QUERY, {})];

		// Assert
		expect(responses).toEqual([
			{ status: 200, body: {} },
			{ status: 200, body: {} }
		]);
	});

	it("should leave out a record of the root's that isn't a project", async () => {
		// Arrange
		const profile = await deliver(PROFILE, ROOT, 'self', {
			basics: { name: 'Local Network' },
			createdAt: '2026-01-01T00:00:00.000Z',
			updatedAt: '2026-01-01T00:00:00.000Z'
		});

		// Act
		const response = await test.query(QUERY, { uri: profile.uri });

		// Assert
		expect(profile.kept).toMatchObject({ basics: { name: 'Local Network' } });
		expect(response.body).toEqual({});
	});
});
