import { AsyncLocalStorage } from 'node:async_hooks';
import type { JsonObject } from '@atproto/lex-json';
import type { Database } from './store';

/**
 * What answers a script's HTTP GET of `url`, in place of the network: a response, or nothing when it can't connect. The
 * body is text, or the JSON object HappyView parsed it into, as `happyview.http` declares.
 */
export type Web = (url: string) => { status: number; body: string | JsonObject } | undefined;

/** The FakeHappyView a script runs in: its records, where its logs go, and what answers its HTTP requests. */
export type Run = { db: Database; logs: string[]; web: Web };

/**
 * Where the runs are kept: on globalThis, since vi.resetModules() makes the next script that loads import these modules
 * afresh, and a copy of its own would find no run.
 */
const RUNS: unique symbol = Symbol.for('localnetwork.fake-happyview.runs');

const holder: typeof globalThis & { [RUNS]?: AsyncLocalStorage<Run> } = globalThis;

const runs = (holder[RUNS] ??= new AsyncLocalStorage<Run>());

/**
 * Calls `script` as a run of `run`. The modules a TypeScript script imports are one copy for every FakeHappyView, so
 * each call finds its own run through the async context it was made in.
 */
export function inRun<T>(run: Run, script: () => T): T {
	return runs.run(run, script);
}

/** The run the calling script is part of. */
export function currentRun(): Run {
	const run = runs.getStore();

	if (!run) throw new Error('No script is running');

	return run;
}
