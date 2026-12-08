// Runs before HappyView stores a computer.localnetwork.locallibrary.keybinds event: the keys someone set in
// locallibrary's player, which it loads on their other computers and anyone can import. Every account's are kept as
// written. There's one per account, at the key `self`.
import type { Event } from 'happyview:lexicons/computer.localnetwork.locallibrary.keybinds';
import type { Decision } from '../../../../lib/records';

export default async function handle(input: Event): Promise<Decision> {
	return input.action === 'delete' || input.rkey === 'self' ? true : null;
}
