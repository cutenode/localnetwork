// src/lib/follow.ts: reading storage and following it without losing what
// lands in between. Each store's own test holds its first read open and writes
// meanwhile; what is here is the order things are handed over in, and what a
// read that fails leaves behind.
import { describe, it, expect } from 'vitest';
import { createChrome, holdNextRead, type ChromeMock } from '../helpers/chrome.ts';
import { flush } from '../helpers/flush.ts';
import { readAndFollow } from '../../src/lib/follow.ts';

declare const chrome: ChromeMock;

describe('reading and following', () => {
	it('hands over what changed during the read after it, in order, then follows', async () => {
		globalThis.chrome = createChrome({ storage: { n: 0 } });
		const { reached, release } = holdNextRead(chrome);
		const seen: [string, unknown][] = [];

		const following = readAndFollow(
			async () => {
				seen.push(['read', (await chrome.storage.local.get('n')).n]);
			},
			(changes) => seen.push(['changed to', changes.n.newValue])
		);

		await reached;
		await chrome.storage.local.set({ n: 1 });
		await chrome.storage.local.set({ n: 2 });
		await flush();
		expect(seen).toEqual([]);

		release();
		await following;
		await chrome.storage.local.set({ n: 3 });
		await flush();
		expect(seen).toEqual([
			['read', 0],
			['changed to', 1],
			['changed to', 2],
			['changed to', 3]
		]);
	});

	it('follows nothing when the read fails, and says why', async () => {
		globalThis.chrome = createChrome();
		const heard: object[] = [];

		const failing = readAndFollow(
			() => Promise.reject(new Error('no storage')),
			(changes) => heard.push(changes)
		);

		chrome.testEmitStorageChange({ n: { newValue: 1 } });
		await expect(failing).rejects.toThrow('no storage');
		chrome.testEmitStorageChange({ n: { newValue: 2 } });
		expect(heard).toEqual([]);
		// The listener it put on first is taken off again, so nothing is held for it either.
		const [[listener]] = chrome.storage.onChanged.addListener.mock.calls;
		expect(chrome.storage.onChanged.removeListener).toHaveBeenCalledWith(listener);
	});
});
