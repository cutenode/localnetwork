import type { FlagKey } from '#lib/flags/keys.generated.ts';
import type { ShowsOn } from '#lib/flags/shows-on.ts';
import type { OsmElement } from '#lib/osm.ts';
/** View models shared between server and browser code. */

import type { BlobRef } from '@atproto/lex-data';
import type { BookingRole } from './bookings.page-only.ts';
import type { Capability, SpaceKind } from './capabilities.ts';
import type { lexicon } from './lexicons/community.ts';
import type { localnetwork } from './lexicons/computer.ts';
import type { ADDRESS } from './places.ts';
import type { Theme } from './theme/record.ts';

export type BlobRefJson = { $type: 'blob'; ref: { $link: string }; mimeType: string; size: number };

type Element<T> = T extends readonly (infer Item)[] ? Item : never;

/** Every key of any object in `T`, which can be a union of the objects a lexicon union allows. */
type Keys<T> = T extends object ? keyof T : never;

type At<T, K> = T extends object ? (K extends keyof T ? T[K] : never) : never;

/**
 * The lexicon type `Lexicon` (src/lib/lexicons, from `pnpm lexicons:types`) in JSON form, cut to the fields `Read` has,
 * as a lenient reader may give it back: any field can be missing, since a reader drops a section it can't parse, and
 * string formats and known values only need to be strings. A field the lexicon doesn't have is `never`.
 */
type Fit<Read, Lexicon> = { [K in keyof Read]: K extends Keys<Lexicon> ? FitValue<Read[K], At<Lexicon, K>> : never };

type FitValue<Read, Lexicon> = Read extends undefined
	? undefined
	: Read extends readonly (infer Item)[]
		? FitValue<Item, Element<Lexicon>>[]
		: Read extends object
			? [Exclude<Lexicon, undefined>] extends [BlobRef]
				? BlobRefJson
				: Fit<Read, Lexicon>
			: Lexicon extends string
				? string
				: Lexicon;

/**
 * `Read`, a record as a reader gives it back or as this app writes it, which fails the type check unless it fits the
 * lexicon type `Lexicon`, so a lexicon change it misses (a field renamed, or of another type) fails `pnpm check`.
 */
export type LexiconRead<Read extends Fit<Read, Lexicon>, Lexicon> = Read;

/** A `community.lexicon.location.address` (ADDRESS in #lib/nsid.ts): only the country is required. */
export type Address = {
	$type: typeof ADDRESS;
	country: string;
	locality?: string;
	region?: string;
	street?: string;
	postalCode?: string;
	name?: string;
};

/**
 * Where a record says it is: an open union whose one member this app knows is an address (addressOf in
 * #lib/places.ts). Another app may write another kind, which this app doesn't show.
 */
export type RecordLocation = Address | { $type: string };

/** A city as views show it, with its coordinates when they're known: a show's calendar event, a venue's city. */
export type Location = {
	city: string;
	region?: string;
	country: string;
	latE6?: number;
	lngE6?: number;
};

/** A link on a profile (`computer.localnetwork.defs#link`). */
export type ProfileLink = { kind: string; url: string; label?: string };

/** A `com.atproto.repo.strongRef`: a record and the version of it that was meant. */
export type StrongRef = { uri: string; cid: string };

/** The colors an owner picked for a page's link-preview card (`computer.localnetwork.defs#cardColors`), each #rrggbb. */
export type CardColors = { background: string; accent: string };

/** A mix on a performer's page (`computer.localnetwork.defs#mix`). */
export type Mix = {
	title: string;
	url: string;
	durationMinutes?: number;
	year?: number;
	/** A locallibrary mix report (see `#lib/mix/report.ts`). */
	tracklist?: BlobRefJson;
	/** The DJ's `computer.localnetwork.dj.set` this mix records. */
	set?: StrongRef;
	/** The DJ's `fm.plyr.track` the mix plays from, when `url` is that track on plyr.fm (see services/mix-recordings.ts). */
	recording?: StrongRef;
	cardColors?: CardColors;
};

/** A DJ's set as the directory serves it (`computer.localnetwork.directory.defs#setView`). */
export type DjSetView = StrongRef & {
	title?: string;
	/** YYYY-MM-DD */
	date: string;
	kind?: string;
	venue?: string;
	location?: { country: string; name?: string; locality?: string; region?: string };
	trackCount: number;
};

/** A city with sets, and how many (`computer.localnetwork.directory.defs#place`). */
export type DirectoryPlace = { city: string; country: string; count: number };

/** An artist a track credits (`#artistCredit`). `mbid` is a bare lowercase UUID. */
export type ArtistCredit = { name: string; mbid?: string };

/** An artist whose tracks the directory's DJs played, with their supports (`#supportedArtist`). */
export type SupportedArtist = ArtistCredit & { supports: number; djCount: number };

/** A track the directory's DJs played, and how many of them did (`#supportedTrack`). */
export type SupportedTrack = {
	key: string;
	title: string;
	artist?: string;
	artists: ArtistCredit[];
	recordingMbId?: string;
	isrc?: string;
	supports: number;
};

/** One time a DJ (the set's author) played a track (`#play`). */
export type TrackPlay = { did: string; set: DjSetView; startSeconds?: number };

/** A track and every time it was played (`#trackPlays`). */
export type TrackPlays = { track: SupportedTrack; plays: TrackPlay[] };

/** A DJ who played an artist's tracks (`#djView`). */
export type DirectoryDj = { did: string };

/** What an artist's page shows: their supports, their tracks' plays, and the DJs by DID. No `artist` when no set credits them. */
export type ArtistSupports = {
	artist?: SupportedArtist;
	tracks: TrackPlays[];
	djs: Record<string, AccountView & DirectoryDj>;
};

/** The charts: the most supported tracks and artists, and the cities with sets. */
export type Charts = { tracks: SupportedTrack[]; artists: SupportedArtist[]; places: DirectoryPlace[] };

/** One public fee level (`#fee`): its tier counts for budget matching. What it costs is private (FeeAmount). */
export type Fee = { tier: string; label?: string };

/** What one fee level costs, in whole currency units (`#feeAmount`), kept in the performer's booking details. */
export type FeeAmount = { tier: string; label?: string; currency: string; minAmount?: number; maxAmount?: number };

/** The kinds of set a performer plays, how long, and who for, as their page and Find DJs show them. */
type PerformerFields = {
	tagline: string;
	genres: string[];
	travel: { radiusKm?: number; international?: boolean; notes?: string };
	formats: string[];
	setTypes: string[];
	setLength: { minMinutes?: number; maxMinutes?: number };
	activeSince: number;
	capacity: { min?: number; max?: number };
	fees: Fee[];
	mixes: Mix[];
	highlights: string[];
	lookingFor: string;
	cardColors: CardColors;
};

/** Who a profile is (`computer.localnetwork.section.defs#basics`). */
export type BasicsSection = {
	name: string;
	avatar?: BlobRefJson;
	bio?: string;
	pronouns?: string;
	location?: RecordLocation;
	links?: ProfileLink[];
};

/** What promoters need to book a performer (`#performer`), all optional. */
export type PerformerSection = Partial<PerformerFields>;

/** Where a promoter books (`#promoter`). */
export type PromoterSection = { cities?: RecordLocation[] };

/** A person's profile (`computer.localnetwork.profile`). A section is on when it's present, even empty. */
export type ProfileRecord = LexiconRead<
	{
		basics: BasicsSection;
		performer?: PerformerSection;
		promoter?: PromoterSection;
		/** The name the DJ plays under when it isn't their own (stageName). */
		alias?: string;
		/** Whether the DJ takes booking inquiries here, which they turn on themself. */
		takesInquiries?: boolean;
		/** The languages its text is written in. */
		langs?: string[];
		/** The look their pages use. What it leaves out comes from the site's look. */
		theme?: Theme;
		createdAt: string;
		updatedAt: string;
	},
	localnetwork.profile.Main
>;

/** A person's profile as the site shows it, read from what the directory indexed. */
export type ProfileView = {
	did: string;
	uri: string;
	cid: string;
	record: ProfileRecord;
	/** The avatar through this site's `/media`, or null without one. */
	avatarUrl: string | null;
};

/** What kind of act it is: an alias has one member, the others several. */
export type ActForm = 'alias' | 'duo' | 'group' | 'collective';

/** An act's public fields (`computer.localnetwork.performer#act`). */
export type ActSubject = { form: ActForm; basics: BasicsSection; performer: PerformerSection };

/**
 * Who a performer's space is for (`computer.localnetwork.performer`): an act, or a DJ under their own name, whose
 * backstage and managers the space holds. `formerly` lists the old project records it was before (LOC-356).
 */
export type PerformerRecord = {
	subject:
		| ({ $type: 'computer.localnetwork.performer#act' } & ActSubject)
		| { $type: 'computer.localnetwork.performer#dj'; did: string };
	/** The languages an act's text is written in. */
	langs?: string[];
	formerly?: string[];
	createdAt: string;
	updatedAt: string;
};

/** A named night or series (`computer.localnetwork.party`), as the root wrote it into the party's space. */
export type PartyRecord = {
	basics: BasicsSection;
	/** The languages its text is written in. */
	langs?: string[];
	/** Absent while it's a draft. */
	publishedAt?: string;
	cardColors?: CardColors;
	createdAt: string;
	updatedAt: string;
};

/** A performer on an event's lineup (`computer.localnetwork.event#credit`), by their performer URI. */
export type EventCredit = { performer: string; startsAt?: string; endsAt?: string };

/**
 * One of an event's pictures (`community.lexicon.calendar.event#media`): its role, its alt text (none for a decorative
 * one) and its size in pixels. Another app's role reads as a string this app doesn't know.
 */
export type EventMedia = LexiconRead<
	{ content: BlobRefJson; role: string; alt?: string; aspect_ratio?: { width: number; height: number } },
	lexicon.calendar.event.Media
>;

/** A night a party puts on (`computer.localnetwork.event`), as the root wrote it into the party's space. */
export type EventRecord = {
	name: string;
	description?: string;
	/** The languages the description is written in. */
	langs?: string[];
	/** With the venue's UTC offset, or the draft's time zone's. Only a draft can be without it, or without a venue. */
	startsAt?: string;
	endsAt?: string;
	/** The IANA time zone a draft keeps its times on while it has no venue. */
	timeZone?: string;
	/** The venue's space. */
	venue?: string;
	tickets?: string;
	/** A `community.lexicon.calendar.event#status` value. */
	status: string;
	/** `public` or `private`, or a value a newer app added, which reads as private. */
	audience: string;
	linkToken?: string;
	/** Absent while it's a draft. */
	publishedAt?: string;
	lineup?: EventCredit[];
	media?: EventMedia[];
	cardColors?: CardColors;
	createdBy: string;
	createdAt: string;
	updatedAt: string;
};

/** A venue's confirmation of an event (`computer.localnetwork.venue.approval`), as the root wrote it into its space. */
export type VenueApprovalRecord = { event: string; approvedBy: string; createdAt: string };

/** How a venue takes events that name it (`computer.localnetwork.venue#approval`'s knownValues). */
export type VenueApproval = 'open' | 'approval';

/** `computer.localnetwork.venue#sources`: a source this app doesn't know yet reads as a person's entry. */
export type VenueSources = { name?: string; address?: string; geo?: string };

/** A real place events happen (`computer.localnetwork.venue`), as the root wrote it into the venue's space. */
export type VenueRecord = {
	name: string;
	address: Omit<Address, '$type'>;
	/** `community.lexicon.location.geo`, its coordinates as decimal strings. */
	geo?: { latitude: string; longitude: string; name?: string };
	/** `community.lexicon.location.fsq`. */
	fsq?: { fsq_place_id: string; latitude?: string; longitude?: string; name?: string };
	/** `#osm`: its OpenStreetMap element. */
	osm?: OsmElement;
	/** About how many people it holds. */
	capacity?: number;
	/** Free text on getting in and around. */
	accessibility?: string;
	/** Free text opening hours. */
	hours?: string;
	/** When its nights end, in minutes after midnight on its clock. Missing reads as 360 (6:00). */
	nightEnds?: number;
	/** `#sources`: which dataset each field came from: `osm`, `fsq` or `geonames`. A field it leaves out a person entered. */
	sources?: VenueSources;
	/** Missing reads as open; a value a newer app added reads as open too. */
	approval?: string;
	cardColors?: CardColors;
	createdAt: string;
	updatedAt: string;
};

/**
 * A performer by what names it: a DJ by their profile, an act by its listing (whose key is its space's key), or a DJ a
 * lineup named before they had a profile, by the root's unclaimed record of them.
 */
export type PerformerRef =
	| { kind: 'dj'; did: string }
	| { kind: 'act'; skey: string }
	| { kind: 'unclaimed'; rkey: string };

/**
 * Who a press kit belongs to, and who manages it: a DJ, with the people who hold presskits.manage for them, hidden ones
 * too.
 */
export type PerformerTeam = PerformerLink & {
	ref: Extract<PerformerRef, { kind: 'dj' }>;
	/** The key of its performer space, which its press kit request space and backstage share; null until a DJ has one. */
	key: string | null;
	/** Where its people's drafts go: a backstage under its key, which only they read (null until a DJ has a key). */
	draftSpace: string | null;
	managers: string[];
	mixes: Mix[];
};

/** A DJ Find DJs lists: their profile, handle, the genres they were found by, and how far they are from the place searched. */
export type ListedDj = { profile: ProfileView; handle: string | null; genres: string[]; distanceKm?: number };

/** One Find DJs result: a listed DJ. */
export type PerformerResult = { kind: 'dj'; dj: ListedDj };

/** A performer as a link names them: a DJ by their profile, with their picture. */
export type PerformerLink = {
	uri: string;
	kind: 'dj';
	name: string;
	/** Their public page: the DJ's profile. */
	href: string;
	avatarUrl: string | null;
};

/**
 * A performer's private booking details (`computer.localnetwork.defs#bookingDetails`), in its booking details space:
 * how to reach them, and what each public fee level costs.
 */
export type BookingDetails = {
	bookingEmail?: string;
	bookingPhone?: string;
	rateNotes?: string;
	techRider?: string;
	hospitality?: string;
	fees?: FeeAmount[];
};

/** A staff read the audit log keeps, which the people it's about see as a receipt. */
export type StaffRead = { staff: AccountView; at: string };

/** A performer's booking details as the site shows them: what's on file, when it changed, and who on staff read it. */
export type BookingDetailsView = {
	details: BookingDetails;
	updatedAt: string | null;
	/** Whether the viewer can change them: only the people who answer its bookings, never staff. */
	editable: boolean;
	receipts: StaffRead[];
};

/** The booking details panel: the details, and a row for each of the performer's public fee levels with its amount. */
export type BookingDetailsPanelData = BookingDetailsView & {
	name: string;
	fees: (Fee & { currency: string; min: string; max: string })[];
};

/** A fee level's row in the profile form, as the text its inputs hold. */
export type FeeFormRow = Record<'label' | 'tier', string>;

/**
 * The profile form's fields by input name, for filling the form back in: a saved profile from `profileFormValues`, or
 * the text a refused save echoes, so number fields can be either.
 */
export type ProfileFormValues = {
	name?: string;
	kind?: string;
	tagline?: string;
	pronouns?: string;
	genres?: string;
	bio?: string;
	city?: string;
	region?: string;
	country?: string;
	latE6?: number | string;
	lngE6?: number | string;
	travelRadiusKm?: number | string;
	international?: boolean;
	travelNotes?: string;
	/** The profile form's "Take inquiries" box. */
	takesInquiries?: boolean;
	alias?: string;
	formats?: string[];
	setTypes?: string[];
	setMin?: number | string;
	setMax?: number | string;
	activeSince?: number | string;
	capacityMin?: number | string;
	capacityMax?: number | string;
	fees?: FeeFormRow[];
	links?: ProfileLink[];
	mixes?: Mix[];
	highlights?: string;
	lookingFor?: string;
	/** The performer's own card colors, when they picked some. */
	cardColors?: CardColors;
	/** A promoter's cities, one row each (the profile form's promoter section). */
	cities?: CityFormRow[];
	message?: string;
	/** Fields only some forms have echo back as text too. */
	[field: string]:
		| string
		| number
		| boolean
		| string[]
		| ProfileLink[]
		| Mix[]
		| FeeFormRow[]
		| CityFormRow[]
		| CardColors
		| undefined;
};

/** A city row in the profile form, as the text its inputs hold. */
export type CityFormRow = { city: string; region: string; country: string };

export type AccountView = { did: string; handle: string | null };

/**
 * A show (`computer.localnetwork.show`): ties the calendar event a DJ announced, under the same record key, to the
 * performer. Everything else about the show is read from that event.
 */
export type ShowRecord = LexiconRead<
	{
		performer: string;
		event: StrongRef;
		createdAt: string;
	},
	localnetwork.show.Main
>;

/**
 * What listings read from a show's calendar event. Its times carry the venue's UTC offset, so their first 16 characters
 * read as the venue's clock, and its ticket link is a web link.
 */
export type ShowEvent = {
	name: string;
	startsAt: string;
	endsAt?: string;
	venue?: string;
	location: Location;
	status?: string;
	tickets?: string;
};

/**
 * A show as pages list it, with its calendar event and its performer. `did` and `rkey` are the repo that announced it
 * and its key.
 */
export type ShowView = {
	uri: string;
	cid: string;
	did: string;
	rkey: string;
	record: ShowRecord;
	event: ShowEvent;
	performer: PerformerLink;
	distanceKm?: number;
};

/** A follow subject's follower count, and whether the viewer is one of them. */
export type FollowState = { followers: number; following: boolean };

export type RequestKind = 'claim' | 'list';

export type RequestStatus = 'pending' | 'approved' | 'rejected' | 'changes_requested' | 'withdrawn';

export type ClaimEvidence = { relationship: string; evidence: string; links?: string[] };

export type RequestRecord = LexiconRead<
	{
		kind: RequestKind;
		/** For a claim on an unclaimed DJ: their record in the root's repo. */
		performer?: string;
		/** For a claim on a venue: its space. */
		space?: string;
		claim?: ClaimEvidence;
		/** For a list request: the DJ's profile to list, and the version it was asked for with. */
		listing?: { subject: string; cid?: string };
		message?: string;
		/** The languages the requester wrote its text in. */
		langs?: string[];
		onBehalfOf?: string;
		withdrawnAt?: string;
		createdAt: string;
		updatedAt?: string;
	},
	localnetwork.moderation.request.Main
>;

export type RequestView = {
	uri: string;
	cid: string;
	rkey: string;
	kind: RequestKind;
	status: RequestStatus;
	requester: AccountView;
	repoDid: string;
	/** The venue a claim is for, when it's a venue's. */
	venue: { key: string; name: string } | null;
	/** The unclaimed DJ a claim is for, when it's one's, with their page and links to check. */
	performer: { name: string; path: string; links: ProfileLink[]; claimedBy: string | null } | null;
	record: RequestRecord;
	createdAt: string;
	updatedAt: string;
	decision: { by: AccountView | null; at: string | null; reason: string | null } | null;
	/** When the requester deleted what it said (the root's record of it), after it was decided. */
	deletedAt: string | null;
};

/** The kinds of record the root writes into a space on someone's behalf, naming them in `onBehalfOf`. */
export type HeldRecordKind = 'request' | 'booking' | 'epkRequest' | 'epkDraft';

/** A record the root wrote for the viewer, as their data page lists it. `excerpt` is what they wrote in it, if anything. */
export type HeldRecordView = {
	uri: string;
	kind: HeldRecordKind;
	title: string;
	excerpt: string | null;
	createdAt: string;
};

/**
 * A browser the viewer is signed in on, as their data page lists it. `browser` is null when its User-Agent named none,
 * and `current` marks the one asking.
 */
export type WebSessionView = {
	browser: string | null;
	signedInAt: string;
	expiresAt: string;
	current: boolean;
};

export type StaffRole = 'admin' | 'moderator';

/** What a moderator can be given on top of their role: changing flags, and managing the groups flags target. */
export type StaffPermission = 'flags' | 'flagGroups';

/** Every feature flag, on or off for whoever is looking. */
export type Flags = Record<FlagKey, boolean>;

/** Flags a staff member sees on or off in one browser, instead of what everyone else sees. */
export type FlagPreview = Partial<Flags>;

export type FlagAccount = { did: string; handle: string | null };

/** A feature flag as the staff console shows it. */
export type FlagView = {
	key: FlagKey;
	description: string;
	/** A release flag goes once it's rolled out; an ops flag stays, and has no signed-out setting of its own. */
	type: 'release' | 'ops';
	/** The kinds of page it changes, from its catalog file. Empty when the file names none. */
	showsOn: ShowsOn[];
	/** When a release flag should be gone from the code, as YYYY-MM-DD. Ops flags stay, so they have none. */
	removeBy?: string;
	/** False when it's turned off for everyone. The gates below are kept for when it's back on. */
	enabled: boolean;
	/** Signed-out visitors have it too. Only ever true while every account does. */
	signedOut: boolean;
	/** Every signed-in account. */
	everyone: boolean;
	percentage: number;
	groups: { rkey: string; name: string }[];
	accounts: FlagAccount[];
	updatedAt: string | null;
	/** A release flag on for every caller, signed out too, and unchanged for 30 days: time to take it out of the code. */
	readyToRemove: boolean;
};

/** A group feature flags can target, and the flags that do. */
export type FlagGroupView = {
	rkey: string;
	name: string;
	description: string | null;
	members: FlagAccount[];
	flags: FlagKey[];
};

/** A staff role. `bootstrap` ones come from `ADMIN_DIDS` and have no record. */
export type StaffMember = {
	did: string;
	handle: string | null;
	role: StaffRole;
	permissions: StaffPermission[];
	grantedBy: string | null;
	note: string | null;
	createdAt: string | null;
	bootstrap: boolean;
};

/** An account still in private spaces with no staff role, because a removal hasn't gone through. */
export type StrayMember = AccountView & { spaces: string[] };

/** A Bluesky verification (`app.bsky.graph.verification`) the root account issued: who, under what handle and name. */
export type IssuedVerification = {
	uri: string;
	cid: string;
	rkey: string;
	subject: string;
	handle: string;
	displayName: string;
	createdAt: string;
};

/** An account's handle, when it points back to the account, and its Bluesky display name, as they are now. */
export type LiveIdentity = { handle: string | null; displayName: string | null };

/** Where an account stands with the root's verifications. `outdated` ones no longer match, so apps don't show them. */
export type VerificationStatus = 'verified' | 'outdated' | 'unverified';

export type Viewer = {
	did: string;
	handle: string | null;
	roles: StaffRole[];
	isAdmin: boolean;
	isStaff: boolean;
	spacesCapable: boolean;
};

export type FieldChange = { field: string; before?: string; after?: string };

export type ShowDetails = {
	title: string;
	date?: string;
	venue?: string;
	location?: RecordLocation;
	capacity?: number;
	budget?: { amount: number; currency: string };
	budgetTier?: string;
	setType?: string;
	setMinutes?: number;
	genres?: string[];
	notes?: string;
};

export type BookingThreadView = {
	space: string;
	skey: string;
	status: string;
	title: string | null;
	showDate: string | null;
	/** Who the inquiry went to: a listed DJ, with their public page. */
	performer: PerformerLink | null;
	promoter: AccountView;
	participants: (AccountView & { role: BookingRole })[];
	/** Who wrote in the thread last (a message, the inquiry, or a status change), to tell whose turn it is. */
	lastAuthor: string | null;
	lastActivityAt: string;
	createdAt: string;
};

/** A thread in the bookings list, where a closed one keeps why: `withdrawn` is a cancelled inquiry nobody confirmed. */
export type BookingListThread = BookingThreadView & { withdrawn: boolean };

/** Who each thread is with, by its space. */
export type ThreadPerformers = Map<string, PerformerLink>;

/** The shows a booking thread links to, which its page shows beside the details. */
export type BookingShowLinks = {
	/** The key of the planner show the inquiry started from. Only the promoter gets it: the planner is their own space. */
	plannerShow: string | null;
	/** The public show the performer's side announced from the thread, as the account that wrote it and its key. */
	announcedShow: { did: string; rkey: string } | null;
};

export type BookingEventView = {
	uri: string;
	kind: 'inquiry' | 'message' | 'status';
	author: AccountView;
	createdAt: string;
	text?: string;
	status?: string;
	show?: ShowDetails;
};

/** What an inbox item is about, which its icon shows. Email and DM opt-ins choose among these too. */
export type NotificationTopic = 'bookings' | 'guests' | 'waitlist' | 'events';

/** Where the inbox is also sent, when someone opts in. */
export type NotificationChannel = 'email' | 'dm';

/** Why a channel stopped sending, which the settings page explains. */
export type PausedReason =
	| 'address_rejected'
	| 'email_unconfirmed'
	| 'email_unverified'
	/** Bluesky chat won't deliver the root's DMs to them: they don't follow it, or allow no DMs. */
	| 'dm_not_allowed';

/**
 * Whether the root account can DM someone on Bluesky now: yes, not until they change their chat settings or follow
 * it, or unknown because Bluesky chat didn't answer.
 */
export type DmAvailability = 'ok' | 'not_allowed' | 'unavailable';

/** One person's setting for a channel, as the settings page shows it. */
export type ChannelView = {
	status: 'active' | 'paused';
	pausedReason: PausedReason | null;
	address: string | null;
	topics: NotificationTopic[];
};

/** One item in someone's inbox, rendered from what happened. `topic` is null for a kind this version doesn't know. */
export type NotificationView = {
	id: string;
	topic: NotificationTopic | null;
	title: string;
	body?: string;
	href: string;
	occurredAt: string;
	read: boolean;
};

/**
 * One row of the inbox: what someone heard about one booking (or other subject) since they last read it, in a
 * sentence, or the last thing that happened once they have.
 */
export type InboxSubjectView = {
	/** Its newest item, which opening the row opens. */
	id: string;
	topic: NotificationTopic | null;
	/** What the subject is called, like the show's title. */
	title: string;
	/** Whose initials stand for it, like the act's name. */
	scope: string;
	summary: string;
	href: string;
	occurredAt: string;
	unread: boolean;
};

export type PlannerSaveView = { rkey: string; performer: string; note?: string; createdAt: string };

export type PlannerShowView = {
	rkey: string;
	details: ShowDetails;
	lineup: { performer: string; slot?: string; status?: string }[];
	/** The languages the show's notes are written in. */
	langs?: string[];
	createdAt: string;
	updatedAt?: string;
};

/** Someone in a performer's, party's or venue's space. */
export type SpacePerson = AccountView & {
	role: string;
	capabilities: Capability[];
	hidden: boolean;
	via: string;
	addedBy: string | null;
	createdAt: string;
	updatedAt: string;
};

/** A performer's, party's or venue's space, as the staff console lists them. */
export type SharedSpaceSummary = {
	uri: string;
	kind: SpaceKind;
	skey: string;
	listed: boolean;
	/** How many people are in it, hidden ones included. */
	people: number;
	createdBy: AccountView;
	createdAt: string;
};

/** An invite to a space nobody has answered yet. */
export type PendingInvite = AccountView & { role: string; createdAt: string; expiresAt: string | null };

/** A request to join a space waiting on an answer. */
export type JoinRequestView = AccountView & { message: string | null; createdAt: string };

/** Somewhere to make an Atmosphere account (hosts.json): sign-up starts at `service`, and handles end in `domain`. */
export type AccountHost = { name: string; domain: string; service: string; country: string; note?: string };
