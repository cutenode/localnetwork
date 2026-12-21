// Runs before HappyView stores a computer.localnetwork.dj.recording event: every account's set recordings with an audio
// blob, with what the site plays them by.
//
// locallibrary uploads a recording to the DJ's own repo, and the set's record points at it. All of them are kept, as
// sets are, since any account can come to start a profile. What's kept is the audio blob as written, how long it
// plays, its title, artist, cover art and download policy (each of its type, within the lexicon's length), and
// createdAt, since locallibrary reads its recordings back through getRecords before replacing one, and keeps the first
// createdAt. Anything else is dropped. HappyView keeps the event's CID either way.
import type { Event } from 'happyview:lexicons/computer.localnetwork.dj.recording';
import { skipOnError } from '../../../../lib/record-scripts/skip';
import { type Decision, isInteger, isObject, isString, recordOf, skip, text } from '../../../../lib/records';

const isBlob = (value: Json | undefined) =>
	isObject(value) &&
	value.$type === 'blob' &&
	isObject(value.ref) &&
	isString(value.ref.$link) &&
	isString(value.mimeType) &&
	isInteger(value.size) &&
	value.size >= 0;

export default async function handle(input: Event): Promise<Decision> {
	return skipOnError(input.uri, () => {
		if (input.action === 'delete') return true;
		const { audioBlob, duration, title, artist, imageUrl, downloadPolicy, createdAt } = recordOf(input);

		if (!isBlob(audioBlob)) return skip(input.uri, 'no audio blob');

		return {
			audioBlob,
			duration: isInteger(duration) && duration > 0 ? duration : undefined,
			title: text(title, 256),
			artist: text(artist, 256),
			imageUrl: text(imageUrl),
			downloadPolicy: text(downloadPolicy, 64),
			createdAt: text(createdAt)
		};
	});
}
