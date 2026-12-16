import { createHash } from 'node:crypto';
import { type DjSet, setName, setPlace } from '#lib/dj.ts';
import { nightLabel } from '#lib/format.ts';
import type { SetCardProps } from '#lib/og/cards/SetCard.svelte';
import { trackArtists } from '#lib/supports.ts';
import type { ProfileView } from '#lib/types.ts';

/** How many named tracks a set's card lists. */
const TRACKS = 3;

/**
 * What a set's card shows, but for the DJ's picture, and the version that names the card: a hash of all of it, the
 * picture by its blob. The card draws from the set and from the DJ's name and picture, which change apart from
 * the set, so no one record's CID names it.
 */
export function setCard(
	set: Pick<DjSet, 'title' | 'venue' | 'location' | 'date' | 'tracks'>,
	dj: string,
	profile: Pick<ProfileView, 'record'> | null
) {
	const tracks = set.tracks
		.flatMap((track, i) =>
			track.trackName && !track.unidentified
				? [
						{
							n: i + 1,
							title: track.trackName,
							artist: trackArtists(track)
								.map(({ name }) => name)
								.join(', ')
						}
					]
				: []
		)
		.slice(0, TRACKS);

	const props = {
		title: setName(set),
		dj,
		night: nightLabel(set.date, true),
		place: setPlace(set),
		count: set.tracks.length,
		tracks
	} satisfies Omit<SetCardProps, 'avatar'>;

	const avatar = profile?.record.basics.avatar?.ref.$link ?? null;
	const version = createHash('sha256').update(JSON.stringify({ props, avatar })).digest('hex').slice(0, 24);

	return { props, version };
}
