// The built-in modules every interpreter provides, which `hpy happyview types` doesn't declare: their documented API
// (https://happyview.wisp.place/docs/reference/scripts/built-in-modules/ and
// https://happyview.wisp.place/docs/getting-started/testing/). It sits outside src/, where HappyView would load it as a
// module. Scripts use the language's own JSON, so internal.json isn't here.

/** What crosses into and out of HappyView: log fields, records, and the JSON a trigger answers with. */
type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

declare module 'internal.logging' {
	type Log = (message: string, fields?: { [key: string]: Json }) => void;

	/** `info`, `warn` and `error` become `script.log` events in the event log; `debug` goes to the process log only. */
	const log: { debug: Log; info: Log; warn: Log; error: Log };

	export default log;
}

declare module 'internal.time' {
	const time: {
		/** Unix milliseconds. */
		now(): number;
		to_iso8601(ms: number): string;
		/** Unix milliseconds, or null for text that doesn't parse. */
		from_iso8601(text: string): number | null;
	};

	export default time;
}

declare module 'internal.tids' {
	const tids: { create(): string; to_tid(ms: number): string; from_tid(tid: string): number };

	export default tids;
}

declare module 'internal.test' {
	type Response = { status: number; body: Json };

	type As = { as?: string };

	type RecordOptions = As & { record?: { [key: string]: Json }; did?: string; rkey?: string };

	type Test = () => void | Promise<void>;

	export function describe(name: string, body: () => void): void;

	export const it: ((name: string, body: Test) => void) & { skip(name: string, body: Test): void };

	export function beforeEach(body: Test): void;

	export function afterEach(body: Test): void;

	type Matchers = {
		toBe(expected: Json): void;
		toEqual(expected: Json): void;
		toBeTruthy(): void;
		toBeNull(): void;
		toContain(expected: Json): void;
		toMatchObject(expected: { [key: string]: Json }): void;
		toThrow(message?: string): void;
	};

	export function expect(actual: Json | Response | (() => void) | Promise<Json>): Matchers & {
		resolves: Matchers;
		rejects: Matchers;
	};

	/** Fires triggers at the project's scripts the way the network or a caller would. */
	export const test: {
		query(nsid: string, params?: { [key: string]: Json }, options?: As): Promise<Response>;
		procedure(nsid: string, input?: { [key: string]: Json }, options?: As): Promise<Response>;
		recordCreate(collection: string, options: RecordOptions): Promise<Response>;
		recordUpdate(collection: string, options: RecordOptions & { rkey: string }): Promise<Response>;
		recordDelete(collection: string, options: As & { did?: string; rkey: string }): Promise<Response>;
		job(type: string, input?: Json, options?: As): Promise<Response>;
		label(
			uri: string,
			label: { val: string; src?: string; neg?: boolean; cts?: string; exp?: string }
		): Promise<Response>;
		/** Answers a library's methods from data for the rest of the file: one response for every call, or a list in order. */
		mock(namespace: string, responses: { [method: string]: Json }): void;
		/** The calls the current test made to a library. */
		calls(namespace: string): { method: string; args: Json[] }[];
		/** The record writes the current test made to the in-process PDS. */
		pdsWrites(): Json[];
	};
}
