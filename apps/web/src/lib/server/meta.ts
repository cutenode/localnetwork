import { type EpkRecord, type EpkView, pressKitPath } from '#lib/epk.ts';
import { type DjSet, setName, setPlace } from '#lib/dj.ts';
import { formatShowDate, kindLabel, placeLabel, pluralize, profileHref, setHref } from '#lib/format.ts';
import { type PageImage, type PageMeta, SITE_NAME } from '#lib/meta.ts';
import { CARD } from '#lib/og/style.ts';
import { bareMbid } from '#lib/supports.ts';
import type { AccountView, ProfileView, ProjectView } from '#lib/types.ts';
import { type PageRecords, recordTags } from './meta-records';
import { isDrawable } from './og/drawable';
import { cardPaths } from './og/paths';
import { djShown, type ShownPerformer } from './shown-performer';
import { jsonLdScript } from '#lib/structured-data.ts';
import { type JsonLdBuilder, jsonLdFor } from './structured-data';

/** About as much of a description as link previews show; longer ones are cut at a word. */
const DESCRIPTION_LENGTH = 200;

type MetaInput = Omit<PageMeta, 'url' | 'type' | 'image'> & {
	/** The page's canonical path. */
	path: string;
	type?: PageMeta['type'];
	/** A picture on this site, by its path. The site's card when left out. */
	image?: Omit<PageImage, 'url'> & { path: string };
};

/** One of the cards the site draws for link previews (routes/og). */
const card = (path: string, alt: string) => ({ path, alt, ...CARD });

const SITE_CARD = card(cardPaths.site, `${SITE_NAME}: find local DJs for your show`);

/**
 * One of a project's cards, while it's active. Otherwise the site's: crawlers ask signed out, and a card follows its
 * page, which only managers and staff can open then. A name the card's fonts can't draw gets the site's too.
 */
const projectCard = (project: ProjectView, path: string, alt: string) =>
	project.status === 'active' && isDrawable(project.profile.name) ? card(path, alt) : undefined;

/** `image`, its address made absolute against `base`. */
const absolute = ({ path, ...picture }: NonNullable<MetaInput['image']>, base: string): PageImage => ({
	url: new URL(path, base).href,
	...picture
});

/** A page's metadata, its addresses made absolute against the site's public URL so every page names the same host. */
export function pageMeta(
	publicUrl: string,
	{ path, type = 'website', image = SITE_CARD, description, ...rest }: MetaInput
): PageMeta {
	return {
		...rest,
		type,
		description: clip(description),
		url: new URL(path, publicUrl).href,
		image: absolute(image, publicUrl)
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

/** A performer's one-line summary: their tagline, or what and where they are. */
const summary = (profile: ProjectView['profile']) =>
	profile.tagline ?? `${kindLabel(profile.kind)} from ${placeLabel(profile)}`;

/** What a project's card says of it: "Neon Tide, a solo DJ from Berlin". */
function projectAlt({ name, kind, location }: ProjectView['profile']): string {
	const label = kindLabel(kind).split(' / ')[0];
	const noun = label.charAt(0).toLowerCase() + label.slice(1);

	return `${name}, ${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun} from ${location.city}`;
}

/**
 * What every page of a performer's shares: it's about them, it shows their card, and while they aren't active only
 * their managers and staff can open it, so search engines are told to skip it.
 */
const performerPage = (project: ProjectView) => ({
	type: 'profile' as const,
	image: projectCard(project, cardPaths.project(project), projectAlt(project.profile)),
	noindex: project.status !== 'active'
});

/** A performer's page. Pages of performers who aren't active only open for their managers and staff. */
export const performerMeta = (publicUrl: string, project: ProjectView): PageMeta =>
	pageMeta(publicUrl, {
		title: project.profile.name,
		description: summary(project.profile),
		path: `/projects/${project.slug}`,
		...performerPage(project)
	});

/** A performer's press kits, listed. */
export const pressKitsMeta = (publicUrl: string, project: ProjectView): PageMeta =>
	pageMeta(publicUrl, {
		title: `${project.profile.name} press kit`,
		description: `Press kit for ${project.profile.name}: ${summary(project.profile)}`,
		path: `/projects/${project.slug}/press-kits`,
		...performerPage(project)
	});

/** What a press kit's metadata reads, all of it from the kit's public part. */
type PressKitSummary = Pick<EpkView, 'rkey' | 'cid'> & {
	record: Pick<EpkRecord, 'title' | 'headline'> & { photos?: { image: { ref: { $link: string } }; alt: string }[] };
};

/** One press kit. Its card shows the first press photo, which is in the public part, or it's the performer's card. */
export function pressKitMeta(
	publicUrl: string,
	project: ProjectView,
	{ rkey, cid, record }: PressKitSummary
): PageMeta {
	const path = pressKitPath(project.slug, rkey);
	const photo = record.photos?.[0];
	const page = performerPage(project);

	return pageMeta(publicUrl, {
		title: `${project.profile.name}: ${record.title}`,
		description: `${project.profile.name}'s press kit: ${record.headline ?? summary(project.profile)}`,
		path,
		...page,
		image: photo
			? projectCard(
					project,
					cardPaths.pressKit(project.slug, { rkey, cid }),
					`${[project.profile.name, record.headline].filter(Boolean).join(', ')}, over their press photo${photo.alt ? `: ${photo.alt}` : ''}`
				)
			: page.image
	});
}

/** Someone's own picture, for a page without a card of its own. */
const pictureOf = (name: string, avatarUrl: string | null) =>
	avatarUrl ? { path: avatarUrl, alt: `${name}'s picture` } : undefined;

/** What a performer's card says of them: "Neon Tide, a DJ from Berlin". */
function performerAlt({ name, kind, basics }: ShownPerformer): string {
	// An initialism (DJ) keeps its capitals.
	const noun = /^[A-Z]{2}/.test(kind) ? kind : kind.charAt(0).toLowerCase() + kind.slice(1);
	const city = basics.location?.city;

	return `${name}, ${/^[aeiou]/i.test(noun) ? 'an' : 'a'} ${noun}${city ? ` from ${city}` : ''}`;
}

/** One of a performer's cards, or none for a name the card's fonts can't draw. */
const performerCard = (shown: ShownPerformer, path: string, alt: string) =>
	isDrawable(shown.name) ? card(path, alt) : undefined;

/** A performer's own card (their picture, name, kind, city and genres), or their picture without one. */
export const performerImage = (shown: ShownPerformer) =>
	performerCard(shown, cardPaths.performer(shown.ref, shown.cid), performerAlt(shown)) ??
	pictureOf(shown.name, shown.avatarUrl);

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
	const location = profile?.record.basics.location;
	const place = location && placeLabel({ location });

	return pageMeta(publicUrl, {
		title: name,
		description: profile?.record.performer?.tagline ?? (place ? `${name}, ${place}` : name),
		path: profileHref(account),
		type: 'profile',
		image: profile?.record.performer ? performerImage(djShown(profile)) : pictureOf(name, profile?.avatarUrl ?? null)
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

/** A DJ's set, at its page under their address, with their picture when they have one. */
export function setMeta(
	publicUrl: string,
	account: AccountView,
	dj: { name: string; avatarUrl: string | null },
	set: Pick<DjSet, 'uri' | 'title' | 'venue' | 'location' | 'date' | 'tracks'>
): PageMeta {
	const place = setPlace(set);

	return pageMeta(publicUrl, {
		title: `${setName(set)} by ${dj.name}`,
		description: `${dj.name} played ${pluralize(set.tracks.length, 'track')}${place ? ` at ${place}` : ''} on ${formatShowDate(set.date)}.`,
		path: setHref(set.uri, account.handle),
		type: 'music.playlist',
		image: dj.avatarUrl ? { path: dj.avatarUrl, alt: `${dj.name}'s picture` } : undefined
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

/** A project's mix's tracklist page, the nth mix on its page. */
export const projectMixMeta = (
	publicUrl: string,
	project: ProjectView,
	mix: { title: string },
	n: number,
	tracks: number
): PageMeta =>
	pageMeta(publicUrl, {
		title: `${mix.title} by ${project.profile.name}`,
		description: `The tracklist of ${mix.title} by ${project.profile.name}: ${pluralize(tracks, 'track')}, when each plays, and how they were mixed.`,
		path: `/projects/${project.slug}/mixes/${n}`,
		...performerPage(project),
		image: projectCard(
			project,
			cardPaths.projectMix(project, n),
			`${mix.title} by ${project.profile.name}, ${pluralize(tracks, 'track')}, with the mix's waveform`
		),
		type: 'music.song'
	});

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
