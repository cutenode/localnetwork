import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import { expect, it, onTestFinished, vi } from 'vitest';

// A fresh machine, such as every CI runner, has no data directory saved yet, so each slot's Postgres has nothing to start
// from but what setup makes. pglite.ts reads the temp folder as it loads, so it loads here, after the folder is swapped.
it("starts every slot's Postgres from an empty temp folder", async () => {
	const dir = await mkdtemp(join(tmpdir(), 'pglite-setup-test-'));

	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	vi.stubEnv('TMPDIR', dir);

	const { default: setup } = await import('./pglite.setup');
	const addresses: unknown[] = [];

	const teardown = await setup({
		globalConfig: { maxWorkers: 3 },
		provide: (_key, value) => addresses.push(...[value].flat())
	});

	onTestFinished(teardown);
	expect(addresses).toHaveLength(3);

	for (const address of addresses) {
		const client = new Client({ connectionString: `postgres://postgres@${String(address)}/postgres` });

		await client.connect();
		onTestFinished(() => client.end());
		expect((await client.query<{ one: number }>('SELECT 1 AS one')).rows).toEqual([{ one: 1 }]);
	}

	// Only the saved data directory is left, with no half-written copy beside it.
	expect(await readdir(dir)).toEqual(['localnetwork-pglite-data.tar']);
});
