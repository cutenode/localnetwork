// `happyview.http` for the TypeScript scripts FakeHappyView runs (vite.config.ts points the specifier here): `get`,
// answered by the FakeHappyView's `web`. Nothing reaches the network, and the other methods aren't here since no script
// sends anything.
import type { JsonObject } from '@atproto/lex-json';
import { currentRun } from './run';

type Response = { status: number; body: string | JsonObject; headers: Record<string, string> };

export default {
	/** The response `web` gives `url`. A URL it can't connect to throws, as the library does. */
	async get(url: string): Promise<Response> {
		const response = currentRun().web(url);

		if (!response) throw new Error(`could not connect to ${url}`);

		return { ...response, headers: {} };
	}
};
