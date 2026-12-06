// Runs before HappyView stores a computer.localnetwork.dj.profile event: every account's DJ playing stats, at the key
// `self`, as written.
//
// locallibrary publishes them, and DJ profiles and press kits show them. All of them are kept, since any account can
// come to start a profile; the app only asks for the DJs it shows, and reads them leniently, a section at a time.
import type { Event } from 'happyview:lexicons/computer.localnetwork.dj.profile';
import type { Decision } from '../../../../lib/records';

export default async function handle(input: Event): Promise<Decision> {
	return input.action === 'delete' || input.rkey === 'self' ? true : null;
}
