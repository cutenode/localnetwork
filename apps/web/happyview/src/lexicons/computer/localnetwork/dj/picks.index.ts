// Runs before HappyView stores a computer.localnetwork.dj.picks event: every account's Picks, at the key `self`.
//
// locallibrary publishes them, and DJ profiles show them. All of them are kept, since any account can come to start a
// profile; the app only asks for the DJs it shows, and reads them leniently. They're kept as written, except that a
// track the DJ chose not to name keeps only that (lib/record-scripts/dj-tracks.ts).
import type { Event } from 'happyview:lexicons/computer.localnetwork.dj.picks';
import { trackList } from '../../../../lib/record-scripts/dj-tracks';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import { type Decision, recordOf, skip } from '../../../../lib/records';

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.action === 'delete') return true;

		if (input.rkey !== 'self') return skip(input.uri, 'not at self');

		return trackList(recordOf(input), input.uri);
	});
}
