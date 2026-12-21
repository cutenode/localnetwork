// Runs before HappyView stores a computer.localnetwork.dj.playlist event: every playlist a DJ shares, at the key their
// computer keeps for it, so sharing it again replaces the one kept.
//
// locallibrary publishes them, and DJ profiles show them. All of them are kept, since any account can come to start a
// profile; the app only asks for the DJs it shows, and reads them leniently. What's kept is the tracks as written,
// except that one the DJ chose not to name keeps only that (lib/record-scripts/dj-tracks.ts), and the string fields
// when they're strings.
import type { Event } from 'happyview:lexicons/computer.localnetwork.dj.playlist';
import { trackList } from '../../../../lib/record-scripts/dj-tracks';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import { type Decision, recordOf } from '../../../../lib/records';

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () =>
		input.action === 'delete' ? true : trackList(recordOf(input), input.uri, { name: 1000, createdAt: undefined })
	);
}
