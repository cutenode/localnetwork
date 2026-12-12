// Loads the extension's classic scripts the way Chrome does (as fresh,
// top-level scripts against the prepared globals) through Vitest's module
// pipeline, so coverage lands on the real files.
//
// `vi.resetModules()` makes each load re-execute the file; the page scripts'
// side effects that outlive a module instance (the content script's document
// listeners and MutationObserver, page-data.ts's wrapped XMLHttpRequest) are
// captured so they can be disposed of between tests.
import { vi } from 'vitest';
import type { ChromeMock, MessageListener, StorageListener, StubEvent } from './chrome.ts';
import { flush, until } from './flush.ts';

declare const chrome: ChromeMock;

/** The marks store downloaded-store.ts defines (see loadStore). */
export type DownloadedStore = typeof TbxDownloaded;

/** The state file's reader and writer, which state-transfer.ts defines (see loadState). */
export type StateTransfer = typeof TbxState;

/**
 * `globalThis` once the shared classic scripts have run: vitest.config.ts publishes each one's
 * global on it, as a browser would, and test/setup.ts takes them away again after every test.
 */
export type PageGlobals = typeof globalThis & {
	TbxDownloaded?: DownloadedStore;
	TbxState?: StateTransfer;
};

type ListenerOptions = boolean | AddEventListenerOptions;

/** A loaded content script, which a test takes down again with `dispose`. */
export interface ContentScript {
	dispose(): void;
}

export async function loadStore() {
	vi.resetModules();
	// @ts-expect-error -- a classic script, run for the global it defines
	await import('../../downloaded-store.ts');

	return TbxDownloaded;
}

// state-transfer.ts reaches for TbxDownloaded, so the store loads with it,
// exactly as the popup page loads the two in that order.
export async function loadState() {
	vi.resetModules();
	// @ts-expect-error -- a classic script, run for the global it defines
	await import('../../downloaded-store.ts');
	// @ts-expect-error -- a classic script, run for the global it defines
	await import('../../state-transfer.ts');

	return TbxState;
}

let live: ContentScript[] = [];

type DocumentListener = [string, EventListenerOrEventListenerObject, ListenerOptions?];

// A page script listens on `document`; an own property shadows the prototype's
// method for as long as it loads, and records what it adds, so that taking the
// script down can take its listeners off again.
const recordDocumentListeners = () => {
	const listeners: DocumentListener[] = [];

	document.addEventListener = function (
		this: Document,
		type: string,
		handler: EventListenerOrEventListenerObject,
		options?: ListenerOptions
	) {
		listeners.push([type, handler, options]);

		return Document.prototype.addEventListener.call(this, type, handler, options);
	};

	return listeners;
};

const removeDocumentListeners = (listeners: DocumentListener[]) => {
	for (const [type, handler, options] of listeners) document.removeEventListener(type, handler, options);
};

/**
 * Runs page-data.ts in this document. It wraps XMLHttpRequest.prototype.open for good and listens
 * for the content script's hello; `dispose` puts back the `open` it found and takes the listener
 * off, so one test's instance never answers another test's requests.
 */
export async function loadPageData(): Promise<ContentScript> {
	vi.resetModules();
	const open = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'open')!;
	const listeners = recordDocumentListeners();

	try {
		// @ts-expect-error -- a classic script, run for what it does to the page
		await import('../../page-data.ts');
	} finally {
		Reflect.deleteProperty(document, 'addEventListener');
	}

	return {
		dispose() {
			removeDocumentListeners(listeners);
			Object.defineProperty(XMLHttpRequest.prototype, 'open', open);
		}
	};
}

export async function loadContentScript(): Promise<ContentScript> {
	vi.resetModules();
	// @ts-expect-error -- a classic script, run for the global it defines
	await import('../../downloaded-store.ts');

	const listeners = recordDocumentListeners();

	// Listeners the script registers with the chrome API, so a disposed
	// instance stops answering messages and storage changes.
	const registered = {
		onMessage: new Array<MessageListener>(),
		onChanged: new Array<StorageListener>()
	};

	const chromeAtLoad = chrome;

	const wrap = <Listener>(event: StubEvent<Listener>, list: Listener[]) => {
		const original = event.addListener;
		event.addListener = vi.fn<(listener: Listener) => void>((fn) => {
			list.push(fn);

			return original(fn);
		});

		return () => (event.addListener = original);
	};

	const unwrapMessage = wrap(chromeAtLoad.runtime.onMessage, registered.onMessage);
	const unwrapChanged = wrap(chromeAtLoad.storage.onChanged, registered.onChanged);

	const RealObserver = globalThis.MutationObserver;
	const observers: MutationObserver[] = [];

	class TrackedObserver extends RealObserver {
		constructor(callback: MutationCallback) {
			super(callback);
			observers.push(this);
		}
	}

	globalThis.MutationObserver = TrackedObserver;

	// Timers the script starts (its coalesced marker pass, its delayed save) go
	// with it too. One left pending would run against the next test's page, or
	// after the file's environment is gone, where there is no `document` at all.
	// Each is cleared with the clearTimeout that matches the setTimeout it came
	// from, which is the fake one under fake timers.
	const timers: [ReturnType<typeof setTimeout>, typeof clearTimeout][] = [];
	const outerSetTimeout = globalThis.setTimeout;
	const outerClearTimeout = globalThis.clearTimeout;

	// SAFETY: it takes setTimeout's arguments and returns the id setTimeout returned; the
	// type only adds Node's `__promisify__`, which neither the script nor the tests call.
	const trackedSetTimeout = ((...args: Parameters<typeof setTimeout>) => {
		const id = outerSetTimeout(...args);
		timers.push([id, outerClearTimeout]);

		return id;
	}) as typeof setTimeout;

	globalThis.setTimeout = trackedSetTimeout;

	// The document's listeners are recorded until the script is ready, not
	// just while it is imported: it starts listening to the page only once its
	// storage reads are in, and one left behind would repaint the next test's
	// page with this one's storage.
	try {
		// @ts-expect-error -- a classic script, run for what it does to the page
		await import('../../content.ts');

		// The script finishes starting up (its storage reads, its first marker
		// pass) after the import resolves, and it is ready exactly when it starts
		// watching the page, which is the last thing that startup does (its
		// storage listener goes on first, so that nothing written during the
		// reads is lost). Waiting for that rather than for a fixed number of
		// turns makes "tests observe a ready script" true rather than likely.
		//
		// Storage that refuses to be read leaves the script with no page to watch
		// and nothing to wait for (two tests are about exactly that), so
		// the wait gives up without an error. The budget is short because
		// everything between the import and the observer is promises already in
		// this worker; it is headroom, not a deadline.
		await until(() => observers.length > 0, { ms: 300 });
		await flush();
	} finally {
		// The own property shadowed Document.prototype's; without it, that one is back.
		Reflect.deleteProperty(document, 'addEventListener');
	}

	const instance = {
		dispose() {
			removeDocumentListeners(listeners);

			for (const observer of observers) observer.disconnect();
			globalThis.MutationObserver = RealObserver;

			for (const [id, clear] of timers) clear(id);

			// A test that turned fake timers on after the load has replaced the
			// wrapper already, and fake timers put the real one back themselves.
			if (globalThis.setTimeout === trackedSetTimeout) globalThis.setTimeout = outerSetTimeout;
			unwrapMessage();
			unwrapChanged();

			for (const fn of registered.onMessage) chromeAtLoad.runtime.onMessage.removeListener(fn);

			for (const fn of registered.onChanged) chromeAtLoad.storage.onChanged.removeListener(fn);
		}
	};

	live.push(instance);

	return instance;
}

export function disposeContentScripts() {
	// Newest first: each instance put back the globals it found, so a later one
	// has to undo its wrappers before an earlier one restores the originals.
	for (const instance of live.toReversed()) instance.dispose();
	live = [];
}
