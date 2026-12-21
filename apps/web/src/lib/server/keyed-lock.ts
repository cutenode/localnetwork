/**
 * One task at a time under each key. The lock is in this process, which assumes one app instance, as the sync engine's
 * space locks do.
 */
export class KeyedLock {
	private readonly tails = new Map<string, Promise<void>>();

	/** Runs `task` once the last task under `key` has settled. */
	async run<T>(key: string, task: () => Promise<T>): Promise<T> {
		const previous = this.tails.get(key);

		const run = (async () => {
			await previous;

			return task();
		})();

		const settled = run.then(
			() => undefined,
			() => undefined
		);

		this.tails.set(key, settled);

		try {
			return await run;
		} finally {
			if (this.tails.get(key) === settled) this.tails.delete(key);
		}
	}
}
