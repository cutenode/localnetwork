import type { z } from 'zod';
import type { epkContentSchema, epkFieldsSchema, epkRecordSchema } from './epk-schema.ts';
import type { localnetwork } from './lexicons/computer.ts';
import type { AccountView, LexiconRead, PerformerSection, PromoterSection } from './types.ts';
import type { VenueRole } from './venues.ts';

/**
 * Press kits (EPKs) as records: a public `computer.localnetwork.epk` in the root account's repo, and a
 * space per press kit for the rest, which people see once someone who manages the performer's press kits
 * grants them access. They change them through drafts. These are the shapes the pages and the server share,
 * and the access rules both sides read the same way.
 */

/** What happens when someone in an audience asks for access. */
export const ACCESS_RULES = ['auto', 'review', 'none'] as const;

export type AccessRule = (typeof ACCESS_RULES)[number];

export const AUDIENCES = ['bookedWith', 'following', 'promoters', 'anyone'] as const;

export type Audience = (typeof AUDIENCES)[number];

/** Who can ask for a press kit's private part, and whether they get it straight away. */
export type EpkAccess = Record<Audience, AccessRule>;

export const AUDIENCE_LABELS: Record<Audience, { label: string; hint: string }> = {
	bookedWith: { label: "People you've booked with", hint: 'Anyone with a booking thread with you' },
	following: { label: 'People you follow', hint: 'Accounts you follow on Bluesky' },
	promoters: { label: 'Promoters', hint: 'Anyone whose profile has its promoter section on' },
	anyone: { label: 'Anyone signed in', hint: 'Every other account' }
};

export const RULE_LABELS: Record<AccessRule, string> = {
	auto: 'Approved automatically',
	review: 'You approve',
	none: "Can't ask"
};

/** The ladder from fully open to closed, most open first. Anything else is a custom mix. */
export const ACCESS_PRESETS: { id: string; label: string; description: string; common?: boolean; access: EpkAccess }[] =
	[
		{
			id: 'open',
			label: 'Open',
			description: 'Anyone signed in gets access as soon as they ask.',
			access: { bookedWith: 'auto', following: 'auto', promoters: 'auto', anyone: 'auto' }
		},
		{
			id: 'promoters',
			label: 'Promoters automatically',
			description: 'Promoters and people you know get in at once. You approve everyone else.',
			common: true,
			access: { bookedWith: 'auto', following: 'auto', promoters: 'auto', anyone: 'review' }
		},
		{
			id: 'known',
			label: 'People you know automatically',
			description: "People you've booked with or follow get in at once. You approve everyone else.",
			access: { bookedWith: 'auto', following: 'auto', promoters: 'review', anyone: 'review' }
		},
		{
			id: 'review',
			label: 'You approve everyone',
			description: 'Anyone signed in can ask, and you decide each time.',
			common: true,
			access: { bookedWith: 'review', following: 'review', promoters: 'review', anyone: 'review' }
		},
		{
			id: 'promoters-ask',
			label: 'Only promoters can ask',
			description: 'Promoters and people you know can ask, and you decide. Nobody else can.',
			access: { bookedWith: 'review', following: 'review', promoters: 'review', anyone: 'none' }
		},
		{
			id: 'known-ask',
			label: 'Only people you know can ask',
			description: "People you've booked with or follow can ask, and you decide. Nobody else can.",
			common: true,
			access: { bookedWith: 'review', following: 'review', promoters: 'none', anyone: 'none' }
		},
		{
			id: 'closed',
			label: 'Nobody can ask',
			description: 'Only the people you add yourself get access.',
			common: true,
			access: { bookedWith: 'none', following: 'none', promoters: 'none', anyone: 'none' }
		}
	];

export const DEFAULT_ACCESS: EpkAccess = ACCESS_PRESETS.find((preset) => preset.id === 'review')!.access;

/** The preset these rules match, or null for a custom mix. */
export function presetFor(access: EpkAccess) {
	return (
		ACCESS_PRESETS.find((preset) => AUDIENCES.every((audience) => preset.access[audience] === access[audience])) ?? null
	);
}

const OPENNESS: Record<AccessRule, number> = { none: 0, review: 1, auto: 2 };

/** The rule for someone in these audiences: the most open of theirs, since everyone signed in is in `anyone`. */
export function ruleFor(access: EpkAccess, audiences: Iterable<Audience>): AccessRule {
	let best: AccessRule = access.anyone;

	for (const audience of audiences) if (OPENNESS[access[audience]] > OPENNESS[best]) best = access[audience];

	return best;
}

/** A rule as a record states it; one this app doesn't know grants nothing. */
export function readRule(value: string | undefined): AccessRule {
	return ACCESS_RULES.find((rule) => rule === value) ?? 'none';
}

export type EpkRecord = LexiconRead<z.infer<typeof epkRecordSchema>, localnetwork.epk.Main>;

export type EpkContent = LexiconRead<z.infer<typeof epkContentSchema>, localnetwork.epk.content.Main>;

export type EpkMix = NonNullable<EpkRecord['mixes']>[number];

export type EpkPhoto = NonNullable<EpkRecord['photos']>[number];

export type EpkQuote = NonNullable<EpkContent['quotes']>[number];

export type EpkView = {
	uri: string;
	/** The repo holding it: the root's. */
	did: string;
	rkey: string;
	/** Changes on every publish, so it identifies the published version. */
	cid: string;
	space: string;
	record: EpkRecord;
};

/** A performer's mixes and press kits are kept to the same size. */
export const MAX_EPKS_PER_PERFORMER = 20;

/** Some fields of a press kit: the public record's at the top level, the private part's under `content`. */
export type EpkFields = LexiconRead<z.infer<typeof epkFieldsSchema>, localnetwork.epk.draft.Fields>;

type PublicValues = Omit<EpkFields, 'content'>;

type ContentValues = NonNullable<EpkFields['content']>;

/** What one field of a press kit holds. */
export type EpkFieldValue =
	| NonNullable<PublicValues[keyof PublicValues]>
	| NonNullable<ContentValues[keyof ContentValues]>;

export const EPK_PUBLIC_FIELDS = ['title', 'headline', 'bio', 'mixes', 'photos', 'access'] as const;

export const EPK_CONTENT_FIELDS = ['bio', 'mixes', 'photos', 'quotes', 'contact', 'techRider'] as const;

/** One field of a press kit, as a draft changes it: `title`, or `content.bio` for the private part's. */
export type EpkField = (typeof EPK_PUBLIC_FIELDS)[number] | `content.${(typeof EPK_CONTENT_FIELDS)[number]}`;

/**
 * Where a draft stands against the published press kit: a draft of one that isn't published yet, one
 * made from the version published now, one made before someone published another, or one whose press
 * kit was deleted since.
 */
export type EpkDraftStatus = 'new' | 'current' | 'behind' | 'deleted';

export type EpkDraftView = {
	uri: string;
	/** The press kit's key: the published one's, or the one a new press kit gets. */
	rkey: string;
	author: AccountView;
	/** The repo holding the draft, where its new photos are: the author's, or the root's on their behalf. */
	repo: string;
	base: { uri: string; cid: string } | null;
	changes: EpkFields;
	previous: EpkFields;
	/** The fields it changes. */
	fields: EpkField[];
	status: EpkDraftStatus;
	createdAt: string;
	updatedAt: string;
};

/** A performer's press kits as its dashboard lists them, with its people's drafts of each, then drafts of unpublished ones. */
export type EpkDashboard = { kits: { epk: EpkView; drafts: EpkDraftView[] }[]; drafts: EpkDraftView[] };

export const DRAFT_STATUS_LABELS: Record<EpkDraftStatus, string> = {
	new: 'New',
	current: 'Up to date',
	behind: 'Behind',
	deleted: 'Deleted'
};

/** A field someone else published since a draft changed it: its value now, when the draft changed it, and in the draft. */
export type EpkConflict = {
	field: EpkField;
	published: EpkFieldValue | undefined;
	previous: EpkFieldValue | undefined;
	draft: EpkFieldValue | undefined;
};

/** A conflict as the dashboard shows it: the field's name, and each value written out. */
export type EpkConflictView = { field: EpkField; label: string; published: string; previous: string; draft: string };

/** A press kit's public page, under its performer's (`href`: the DJ's profile). */
export const pressKitPath = (href: string, rkey: string) => `${href}/press-kits/${rkey}`;

/**
 * Where a performer's press kit pages are: each one's public page, its editor and who can see it, a new one's editor,
 * and the list they're kept in.
 */
export type KitLinks = {
	view: (rkey: string) => string;
	edit: (rkey: string) => string;
	access: (rkey: string) => string;
	create: string;
	list: string;
	/** The performer's page, opened on its press kits. */
	home: string;
};

/** A performer's press kits, under their page (`href`), where they're edited in place too. */
export const kitLinks = (href: string): KitLinks => ({
	view: (rkey) => pressKitPath(href, rkey),
	edit: (rkey) => `${pressKitPath(href, rkey)}?edit`,
	access: (rkey) => `/dashboard/press-kits/${rkey}/access`,
	create: `${href}/press-kits/new`,
	list: '/dashboard/press-kits',
	home: `${href}?tab=press-kits`
});

/** A published press kit as a list of them shows it: its page, what it's called and says, who can ask, and when it changed. */
export type EpkCard = {
	uri: string;
	href: string;
	title: string;
	headline?: string;
	access: string;
	updatedAt: string;
};

export const epkCard = (epk: EpkView, href: string): EpkCard => ({
	uri: epk.uri,
	href,
	title: epk.record.title,
	headline: epk.record.headline,
	access: presetFor(epk.record.access)?.label ?? 'Custom access',
	updatedAt: epk.record.updatedAt ?? epk.record.createdAt
});

/** Someone waiting to hear whether they can see one of a performer's press kits. */
export type EpkWaiting = { epk: { rkey: string; title: string }; requester: AccountView; createdAt: string };

/** What publishing a draft did: published it, or found fields someone else published since, and wrote nothing. */
export type EpkPublishResult = { kind: 'published'; epk: EpkView } | { kind: 'conflict'; conflicts: EpkConflict[] };

export type EpkRequestStatus = 'pending' | 'approved' | 'declined' | 'withdrawn';

export type EpkRequestView = {
	uri: string;
	requester: AccountView;
	message: string | null;
	status: EpkRequestStatus;
	/** What the press kit's rules say for this person. */
	rule: AccessRule;
	createdAt: string;
	decidedAt: string | null;
};

/**
 * What a press kit's managers see about someone asking for it: the promoter and DJ sections of their own profile, each
 * null when it's off, and the venues they're in.
 */
export type RequesterAbout = {
	promoter: PromoterSection | null;
	performer: Pick<PerformerSection, 'genres'> | null;
	venues: VenueRole[];
};

export type EpkGrantView = {
	subject: AccountView;
	via: 'auto' | 'approved' | 'invited';
	createdAt: string;
};

/** How a grant came about, from its record or index row, where a value this app doesn't know reads as approved. */
export const grantVia = (via: string): EpkGrantView['via'] => (via === 'auto' || via === 'invited' ? via : 'approved');

/** A receipt of someone with access viewing a press kit's private part, for the people who manage it. */
export type EpkViewReceipt = {
	/** The audit entry recording the view. */
	id: string;
	viewer: AccountView;
	epk: { uri: string; rkey: string; title: string };
	viewedAt: string;
};

/** Where the viewer stands with a press kit's private part. */
export type EpkAccessState =
	| { kind: 'manager' }
	| { kind: 'granted'; since: string }
	| { kind: 'signedOut'; rule: AccessRule }
	| { kind: 'pending'; since: string; approved: boolean }
	| { kind: 'declined' }
	| { kind: 'canAsk'; rule: AccessRule }
	| { kind: 'closed' };

/** Where something in a press kit shows: to everyone, to people with access, or nowhere. */
export type Visibility = 'public' | 'private' | 'hidden';

export type EpkFormPhoto = {
	cid: string;
	alt: string;
	credit: string;
	visibility: Visibility;
	width?: number;
	height?: number;
};

/** What the press kit form shows, from saved records or from a submission that failed. */
export type EpkFormValues = {
	/** The version of the public record the form was opened on, which a save swaps on; empty for a new press kit. */
	cid: string;
	title: string;
	headline: string;
	bio: string;
	longBio: string;
	preset: string;
	access: EpkAccess;
	/** The performer's mixes, each shown to everyone, on request or not at all. */
	mixes: { title: string; url: string; visibility: Visibility }[];
	/** Mixes only in this press kit, like unreleased promos. */
	extraMixes: { title: string; url: string; visibility: Visibility }[];
	photos: EpkFormPhoto[];
	quotes: EpkQuote[];
	email: string;
	phone: string;
	contactNote: string;
	techRider: string;
};

/** The long edge press asks for, and the smallest that still works on the web. */
export const PRESS_LONG_EDGE = 3000;

export const WEB_LONG_EDGE = 1440;

export function photoSize(width?: number, height?: number): 'press' | 'web' | 'small' | null {
	if (!width || !height) return null;
	const edge = Math.max(width, height);

	return edge >= PRESS_LONG_EDGE ? 'press' : edge >= WEB_LONG_EDGE ? 'web' : 'small';
}

export function orientation(width: number, height: number): 'landscape' | 'portrait' | 'square' {
	const ratio = width / height;

	return ratio > 1.05 ? 'landscape' : ratio < 0.95 ? 'portrait' : 'square';
}

/**
 * What press and promoters ask of a set of photos: 3 to 5 of them, every orientation so nothing
 * gets cropped, 3,000 px on the long edge, and a credit for the photographer.
 */
export function pressChecks(photos: { width?: number; height?: number; credit?: string }[]) {
	const sized = photos.filter((photo) => photo.width && photo.height);
	const orientations = new Set(sized.map((photo) => orientation(photo.width!, photo.height!)));

	return [
		{ label: '3 or more photos', done: photos.length >= 3 },
		{ label: 'Landscape, portrait and square', done: orientations.size === 3 },
		{
			label: '3,000 px on the long edge',
			done: photos.length > 0 && photos.every((photo) => photoSize(photo.width, photo.height) === 'press')
		},
		{ label: 'Every photo credited', done: photos.length > 0 && photos.every((photo) => photo.credit) }
	];
}

/** An empty press kit form: no mixes on the performer yet, and the default rules. @internal */
export const epkFormDefaults: EpkFormValues = {
	cid: '',
	title: '',
	headline: '',
	bio: '',
	longBio: '',
	preset: 'review',
	access: DEFAULT_ACCESS,
	mixes: [],
	extraMixes: [],
	photos: [],
	quotes: [],
	email: '',
	phone: '',
	contactNote: '',
	techRider: ''
};
