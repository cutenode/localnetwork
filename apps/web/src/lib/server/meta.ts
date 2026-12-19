import { type DjSet, setName, setPlace } from '#lib/dj.ts';
import { formatShowDate, placeLabel, pluralize, profileHref, setHref } from '#lib/format.ts';
import { type PageImage, type PageMeta, SITE_NAME } from '#lib/meta.ts';
import CLIP_ENCODE from '#lib/og/clip-encode.json' with { type: 'json' };
import { isDrawable } from '#lib/og/drawable.ts';
import { SERVED } from '#lib/og/style.ts';
import { addressOf } from '#lib/places.ts';
import { bareMbid } from '#lib/supports.ts';
import type { AccountView, PerformerTeam, ProfileView } from '#lib/types.ts';
import { type PageRecords, recordTags } from './meta-records';
import { cardPaths } from './og/paths';
import { setCard } from './og/set-card';
import { rkeyOf } from './atproto/spaces';
import type { UnclaimedDjView } from './services/unclaimed-djs';
import { djShown, type ShownPerformer } from './shown-performer';
import { jsonLdScript } from '#lib/structured-data.ts';
import { type JsonLdBuilder, jsonLdFor } from './structured-data';

/** About as much of a description as link previews show; longer ones are cut at a word. */
const DESCRIPTION_LENGTH = 200;

type MetaInput = Omit<PageMeta, 'url' | 'type' | 'image' | 'video'> & {
	/** The page's canonical path. */
	path: string;
	/** `video.other` when there's a video, `website` when not. */
	type?: PageMeta['type'];
	/** A picture on this site, by its path. The site's card when left out. */
	image?: Omit<PageImage, 'url'> & { path: string };
	/** A clip on this site, by its path, encoded as `og/clip-encode.json` says. */
	video?: string;
};

/** One of the cards the site draws for link previews (routes/og). */
const card = (path: string, alt: string) => ({ path, alt, ...SERVED });

const SITE_CARD = card(cardPaths.site, `${SITE_NAME}: find local DJs for your show`);

/** `image`, its address made absolute against `base`. */
const absolute = ({ path, ...picture }: NonNullable<MetaInput['image']>, base: string): PageImage => ({
	url: new URL(path, base).href,
	...picture
});

/** A page's metadata, its addresses made absolute against the site's public URL so every page names the same host. */
export function pageMeta(
	publicUrl: string,
	{ path, video, type = video ? 'video.other' : 'website', image = SITE_CARD, description, ...rest }: MetaInput
): PageMeta {
	return {
		...rest,
		type,
		description: clip(description),
		url: new URL(path, publicUrl).href,
		image: absolute(image, publicUrl),
		...(video && {
			video: { url: new URL(video, publicUrl).href, width: CLIP_ENCODE.width, height: CLIP_ENCODE.height }
		})
	};
}

/** Whether `image` is a card the site draws for the page (routes/og), not the site's own or a picture someone uploaded. */
function isDrawnCard(image: PageImage | undefined): boolean {
	const path = image && new URL(image.url).pathname;

	return !!path?.startsWith('/og/') && path !== cardPaths.site;
}

function clip(text: string): string {
	const flat = text.replace(/\s+/g, ' ').trim();

	if (flat.length <= DESCRIPTION_LENGTH) return flat;
	const cut = flat.slice(0, DESCRIPTION_LENGTH - 1);
	const space = cut.lastIndexOf(' ');

	return `${(space > 0 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}…`;
}

/** Someone's own picture, for a page without a card of its own. */
const pictureOf = (name: string, avatarUrl: string | null) =>
	avatarUrl ? { path: avatarUrl, alt: `${name}'s picture` } : undefined;

/** What a performer's card says of them: "Neon Tide, a DJ from Berlin". */
function performerAlt({ name, kind, basics }: ShownPerformer): string {
	// An initialism (DJ) keeps its capitals.
	const noun = /^[A-Z]{2}/.test(kind) ? kind : kind.charAt(0).toLowerCase() + kind.slice(1);
	const city = addressOf(basics.location)?.locality;

	return `${name}, ${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}${city ? ` from ${city}` : ''}`;
}

/** One of a performer's cards, or none for a name the card's fonts can't draw. */
const performerCard = (shown: ShownPerformer, path: string, alt: string) =>
	isDrawable(shown.name) ? card(path, alt) : undefined;

/**
 * A performer's own card (their picture, name, kind, city and genres, their next gig and their latest mix's waveform),
 * or their picture without one. Their gigs aren't looked up for the page, so only the mix is in its alt text.
 */
export const performerImage = (shown: ShownPerformer) =>
	performerCard(
		shown,
		cardPaths.performer(shown.ref, shown.cid),
		`${performerAlt(shown)}${shown.performer.mixes?.some((mix) => mix.tracklist) ? ', with the waveform of their latest mix' : ''}`
	) ?? pictureOf(shown.name, shown.avatarUrl);

/**
 * A person's profile, at their current handle, with a DJ's card (a profile with the performer section) or their
 * picture. An account without a profile record has only its name.
 */
export function profileMeta(
	publicUrl: string,
	account: AccountView,
	profile: ProfileView | null,
	name: string
): PageMeta {
	const place = placeLabel(profile?.record.basics.location);

	return pageMeta(publicUrl, {
		title: name,
		description: profile?.record.performer?.tagline ?? (place ? `${name}, ${place}` : name),
		path: profileHref(account),
		type: 'profile',
		image: profile?.record.performer ? performerImage(djShown(profile)) : pictureOf(name, profile?.avatarUrl ?? null)
	});
}

/**
 * A performer's press kit, under their page. Its card shows its first press photo, which is in the public part, or the
 * performer's card without one; without a card, their picture. `editing` is its editor, or a new one's, which only the
 * people who manage it open, so search engines leave it out.
 */
export function pressKitMeta(
	publicUrl: string,
	team: Pick<PerformerTeam, 'name' | 'avatarUrl'>,
	kit: {
		path: string;
		title: string;
		headline?: string;
		editing?: boolean;
		/** The published press kit, for its card: its key, its version and its public part's first photo. */
		published?: { rkey: string; cid: string; photo?: { alt: string } };
	},
	shown?: ShownPerformer | null
): PageMeta {
	const { published } = kit;
	const photo = published?.photo;

	const image =
		shown && published && photo
			? performerCard(
					shown,
					cardPaths.pressKit(published),
					`${[shown.name, kit.headline].filter(Boolean).join(', ')}, over their press photo${photo.alt ? `: ${photo.alt}` : ''}`
				)
			: shown && performerCard(shown, cardPaths.performer(shown.ref, shown.cid), performerAlt(shown));

	return pageMeta(publicUrl, {
		title: kit.editing ? `Editing ${kit.title}` : `${team.name}: ${kit.title}`,
		description: `${team.name}'s press kit${kit.headline ? `: ${kit.headline}` : ''}`,
		path: kit.path,
		type: 'profile',
		image: image ?? pictureOf(team.name, team.avatarUrl),
		noindex: !!kit.editing
	});
}

/** A mix's tracklist page, the `n`th mix on its performer's page at `href`, with the mix's card. */
export const mixMeta = (
	publicUrl: string,
	shown: ShownPerformer,
	href: string,
	mix: { title: string },
	n: number,
	tracks: number
): PageMeta =>
	pageMeta(publicUrl, {
		title: `${mix.title} by ${shown.name}`,
		description: `The tracklist of ${mix.title} by ${shown.name}: ${pluralize(tracks, 'track')}, when each plays, and how they were mixed.`,
		path: `${href}/mixes/${n}`,
		type: 'music.song',
		image: performerCard(
			shown,
			cardPaths.mix(shown.ref, n, shown.cid),
			`${mix.title} by ${shown.name}, ${pluralize(tracks, 'track')}, with the mix's waveform`
		)
	});

/**
 * The page of a DJ a lineup names before they have a profile, at `path`, with their card. Nobody has said who this is
 * yet, so search engines wait for their profile.
 */
export const unclaimedDjMeta = (
	publicUrl: string,
	dj: Pick<UnclaimedDjView, 'rkey' | 'cid' | 'name' | 'links'>,
	path: string
): PageMeta =>
	pageMeta(publicUrl, {
		title: dj.name,
		description: `${dj.name} plays on lineups on Local Network, and hasn't claimed this page yet.`,
		path,
		image: isDrawable(dj.name)
			? card(
					cardPaths.unclaimedDj(dj),
					`${dj.name}, a DJ not on Local Network yet${dj.links.length ? ', and where to find them' : ''}`
				)
			: undefined,
		noindex: true
	});

/**
 * A DJ's set, at its page under their address, with its card, or their picture for a name the card's fonts can't draw.
 */
export function setMeta(
	publicUrl: string,
	account: AccountView,
	dj: { name: string; profile: ProfileView | null },
	set: Pick<DjSet, 'uri' | 'title' | 'venue' | 'location' | 'date' | 'tracks'>
): PageMeta {
	const place = setPlace(set);
	const name = setName(set);
	const played = `played ${pluralize(set.tracks.length, 'track')}${place ? ` at ${place}` : ''}`;

	return pageMeta(publicUrl, {
		title: `${name} by ${dj.name}`,
		description: `${dj.name} ${played} on ${formatShowDate(set.date)}.`,
		path: setHref(set.uri, account.handle),
		type: 'music.playlist',
		image: isDrawable(name)
			? card(
					cardPaths.set(account.did, rkeyOf(set.uri), setCard(set, dj.name, dj.profile).version),
					`${name} by ${dj.name}, who ${played}, with the first tracks`
				)
			: pictureOf(dj.name, dj.profile?.avatarUrl ?? null)
	});
}

/**
 * An artist's page: which DJs played their tracks. One no set credits yet, named only by what was typed into its
 * address, is kept out of search.
 */
export function artistMeta(publicUrl: string, name: string | null, path: string, credited: boolean): PageMeta {
	// Only an artist with a MusicBrainz ID, whose page is /artists/<mbid>, has a card.
	const mbid = path.startsWith('/artists/') ? bareMbid(path.slice('/artists/'.length)) : undefined;

	return pageMeta(publicUrl, {
		title: name ?? 'Artist',
		description: `Which Local Network DJs played ${name ? `${name}'s` : "this artist's"} tracks, and where.`,
		path,
		image:
			mbid && credited && name && isDrawable(name)
				? card(cardPaths.artist(mbid), `${name}: played by Local Network DJs, with their most played tracks`)
				: undefined,
		noindex: !credited
	});
}

/**
 * `meta`, with what only a page search engines may list carries set aside for the server hook to write into its head:
 * the records behind it as at-tags, and its structured data (see crawler-head.ts). A page kept out of search gets
 * neither, and its records aren't even looked up. While pauseOgCards is on, a card drawn for the page gives way to the
 * site's, since the card routes don't draw then.
 */
export async function listed(
	locals: Pick<App.Locals, 'crawlerHead' | 'flags'>,
	meta: PageMeta,
	{ records, jsonLd }: { records?: () => PageRecords | Promise<PageRecords>; jsonLd?: JsonLdBuilder | null }
): Promise<PageMeta> {
	const shown =
		locals.flags.pauseOgCards && isDrawnCard(meta.image) ? { ...meta, image: absolute(SITE_CARD, meta.url) } : meta;

	if (shown.noindex) return shown;
	const head = [records && recordTags(await records()), jsonLd && jsonLdScript(jsonLdFor(shown, jsonLd))];

	locals.crawlerHead = head.filter(Boolean).join('');

	return shown;
}
