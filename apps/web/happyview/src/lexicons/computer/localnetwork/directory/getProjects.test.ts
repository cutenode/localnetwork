import { afterEach, describe, expect, it, test } from 'internal.test';
import { publish, removeProjects, urisIn } from '../../../../lib/query-testing';
import { ROOT } from '../../../../lib/record-testing';

const QUERY = 'computer.localnetwork.directory.getProjects';

describe(QUERY, () => {
	afterEach(removeProjects);

	it('should answer in the order asked for, each once, in any status, without unknown URIs', async () => {
		// Arrange
		const archived = await publish('3lbx2kq7aaa2c', {}, { status: 'archived' });
		const active = await publish('3lbx2kq7bbb2c');
		const missing = `at://${ROOT}/computer.localnetwork.project/3lbx2kq7zzz2c`;

		// Act
		const response = await test.query(QUERY, { uris: [active, missing, archived, active] });

		// Assert
		expect(urisIn(response.body, 'projects')).toEqual([active, archived]);
	});

	it('should answer with one project when given one URI', async () => {
		// Arrange
		const project = await publish('3lbx2kq7aaa2c');

		// Act
		const response = await test.query(QUERY, { uris: project });

		// Assert
		expect(urisIn(response.body, 'projects')).toEqual([project]);
	});
});
