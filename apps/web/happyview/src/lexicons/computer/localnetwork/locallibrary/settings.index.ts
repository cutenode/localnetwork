// Runs before HappyView stores a computer.localnetwork.locallibrary.settings event: a DJ's rekordbox My Settings, which
// locallibrary publishes and reads back on another computer, from any account. Every account's are kept as written.
// There's one per account, at the key `self`.
import type { Event } from 'happyview:lexicons/computer.localnetwork.locallibrary.settings';
import type { Decision } from '../../../../lib/records';

export default async function handle(input: Event): Promise<Decision> {
	return input.action === 'delete' || input.rkey === 'self' ? true : null;
}
