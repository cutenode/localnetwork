import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import type { TestProject } from 'vitest/node';
import { startPostgres } from './pglite';

declare module 'vitest' {
	export interface ProvidedContext {
		/** Each worker slot's Postgres, as `host:port`, at its VITEST_POOL_ID less one. */
		postgres: string[];
	}
}

/** What setup uses of the project: how many worker slots it has, and the way to hand their tests a value. */
type Project = { globalConfig: Pick<TestProject['globalConfig'], 'maxWorkers'>; provide: TestProject['provide'] };

/**
 * Starts a Postgres for each of the server tests' worker slots, each in a thread of its own (pglite.thread.ts), for the
 * slot's test files to share one after another (testing/happyview.ts). Each test file runs in a new process, and
 * starting Postgres there took 0.25 s a file, on the clock of whichever test came first.
 */
export default async function setup(project: Project): Promise<() => Promise<void>> {
	// The data directory they start from is made first, once. The threads share this process's pid, so on a fresh machine
	// they'd all save their own to the same aside file (pglite.ts), and all but the first would fail to move it in.
	await (await startPostgres()).close();

	const threads = Array.from(
		{ length: project.globalConfig.maxWorkers },
		() => new Worker(new URL('./pglite.thread.ts', import.meta.url))
	);

	project.provide(
		'postgres',
		await Promise.all(threads.map(async (thread) => String((await once(thread, 'message'))[0])))
	);

	return async () => {
		await Promise.all(threads.map((thread) => thread.terminate()));
	};
}
