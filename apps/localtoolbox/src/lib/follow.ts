// Reading storage and following it, without losing what lands in between.
//
// A store reads its key, then listens for changes to it. Done in that order, a
// write made while the read is out is never seen: the read answers with what
// was there before it, and nothing was listening yet. The store keeps the older
// value until the key changes again or the popup is reopened. So the listener
// goes on first, holds what it hears until the read is in, and then hands it
// over, in the order it came.
//
// content.ts does the same for the page, by hand: it is a classic script and
// cannot import this.

type StorageListener = (changes: Record<string, chrome.storage.StorageChange>, area: chrome.storage.AreaName) => void;

/**
 * Runs `read`, then follows storage with `onChange`, which hears every change since `read` started.
 *
 * Where `read` throws (no storage to read, or none granted), nothing is followed and the error is
 * rethrown for the store to handle as it did before.
 *
 * @param read takes in what storage holds
 * @param onChange takes in a change, as chrome.storage.onChanged hands one over
 */
export async function readAndFollow(read: () => Promise<void>, onChange: StorageListener) {
	let heard: Parameters<StorageListener>[] | null = [];

	const listener: StorageListener = (...change) => {
		if (heard) heard.push(change);
		else onChange(...change);
	};

	chrome.storage.onChanged.addListener(listener);

	try {
		await read();
	} catch (e) {
		chrome.storage.onChanged.removeListener(listener);
		throw e;
	}

	for (const change of heard) onChange(...change);
	heard = null;
}
