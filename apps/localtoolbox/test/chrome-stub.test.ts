// The tests' stand-in for Chrome (helpers/chrome.ts), where it has to do more
// than Chrome does for a test to fail when it should.
import { expect, it } from 'vitest';
import { createChrome } from './helpers/chrome.ts';

// A content script that keeps the channel open and then throws never answers,
// and a panel would wait for good. A test left waiting would hang to its
// timeout and only then fail, so the stand-in fails the question at once.
it('fails a question whose listener kept the channel open and then threw', async () => {
	// Vitest reports any rejection nobody handled as an error of the whole run.
	// This one is made on purpose, so Vitest's own listeners stand aside for it.
	const vitestListeners = process.listeners('unhandledRejection');

	process.removeAllListeners('unhandledRejection');

	try {
		const chrome = createChrome();

		chrome.runtime.onMessage.addListener(() => {
			void Promise.resolve().then(() => {
				throw new Error('nothing to answer with');
			});

			return true;
		});

		await expect(chrome.testSendMessage({ type: 'GET_DOWNLOAD_DETAILS' })).rejects.toThrow('nothing to answer with');
	} finally {
		for (const listener of vitestListeners) process.on('unhandledRejection', listener);
	}
}, 2000);

it('answers a question whose listener kept the channel open, and then stops listening for failures', async () => {
	const before = process.listenerCount('unhandledRejection');
	const chrome = createChrome();

	chrome.runtime.onMessage.addListener((_message, _sender, sendResponse) => {
		void Promise.resolve().then(() => sendResponse({ ok: true }));

		return true;
	});

	await expect(chrome.testSendMessage({ type: 'GET_DOWNLOAD_DETAILS' })).resolves.toEqual({ ok: true });
	expect(process.listenerCount('unhandledRejection')).toBe(before);
});
