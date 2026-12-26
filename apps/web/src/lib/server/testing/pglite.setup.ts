import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
	export interface ProvidedContext {
		/** Each worker slot's Postgres, as `host:port`, at its VITEST_POOL_ID less one. */
		postgres: string[];
	}
}

/**
 * Starts a Postgres for each of the server tests' worker slots, each in a thread of its own (pglite.thread.ts), for the
 * slot's test files to share one after another (testing/happyview.ts). Each test file runs in a new process, and
 * starting Postgres there took 0.25 s a file, on the clock of whichever test came first.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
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
