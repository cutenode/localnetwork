// content.ts, the two questions it keeps the channel open for and answers once
// the page has started (GET_DOWNLOAD_DETAILS, GET_ARTIST_PROFILES). One it
// never answered would leave a panel waiting for good, and a test that awaited
// it would only hang to its timeout and fail on the clock. These give each
// answer a few turns, and then say whether it came.
import { it, expect, afterEach, beforeEach, vi } from 'vitest';
import { loadContentScript, disposeContentScripts } from '../helpers/load.ts';
import { flush } from '../helpers/flush.ts';
import { render } from '../helpers/dom.ts';
import type { ChromeMock } from '../helpers/chrome.ts';
import type { PageRequest } from '$lib/types';

declare const chrome: ChromeMock;

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(disposeContentScripts);

it.for<PageRequest>([{ type: 'GET_DOWNLOAD_DETAILS' }, { type: 'GET_ARTIST_PROFILES', permalinks: ['/bicep'] }])(
	'answers $type once the page has started',
	async (question) => {
		render('<p>the stream</p>', '/stream');
		await loadContentScript();

		let answer: unknown;

		void chrome.testSendMessage(question).then((reply) => (answer = reply));
		await flush();

		expect(answer).toMatchObject({ ok: true });
	}
);
