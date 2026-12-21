/**
 * Lexicon NSIDs used by Local Network. The namespace is `computer.localnetwork`,
 * the reverse of the app's domain, localnetwork.computer.
 */
export const NS = 'computer.localnetwork' as const;

export const COLLECTION = {
	auditEntry: `${NS}.audit.entry`,
	request: `${NS}.moderation.request`,
	decision: `${NS}.moderation.decision`,
	staffRole: `${NS}.staff.role`,
	/** Who a feature flag is on for, in the staff space. */
	staffFlag: `${NS}.staff.flag`,
	/** A named group of accounts feature flags can target, in the staff space. */
	staffGroup: `${NS}.staff.group`,
	bookingInquiry: `${NS}.booking.inquiry`,
	bookingMessage: `${NS}.booking.message`,
	bookingStatus: `${NS}.booking.status`,
	plannerSave: `${NS}.planner.save`,
	plannerShow: `${NS}.planner.show`,
	/** A DJ's library stats, written by locallibrary to the DJ's own repo. */
	djProfile: `${NS}.dj.profile`,
	/** A DJ's set, written by locallibrary to the DJ's own repo. */
	djSet: `${NS}.dj.set`,
	/** A DJ's Picks, written by locallibrary to the DJ's own repo. */
	djPicks: `${NS}.dj.picks`,
	/** A playlist a DJ shares, written by locallibrary to the DJ's own repo. */
	djPlaylist: `${NS}.dj.playlist`,
	/** A DJ set's recording, uploaded by locallibrary to the DJ's own repo, which a set's `recording` can point at. */
	djRecording: `${NS}.dj.recording`,
	/** A DJ's rekordbox settings, written by locallibrary to the DJ's own repo. */
	locallibrarySettings: `${NS}.locallibrary.settings`,
	/** The keys someone set in locallibrary's player, written by locallibrary to their own repo. */
	locallibraryKeybinds: `${NS}.locallibrary.keybinds`,
	epk: `${NS}.epk`,
	epkContent: `${NS}.epk.content`,
	epkRequest: `${NS}.epk.request`,
	/** The root's record of a manager's answer to a press kit request, in the performer's request space. */
	epkDecision: `${NS}.epk.decision`,
	epkGrant: `${NS}.epk.grant`,
	/** Someone's unpublished changes to a press kit, in their repo in the performer's backstage. */
	epkDraft: `${NS}.epk.draft`,
	/** A show a DJ announced, in their own repo beside its calendar event. */
	show: `${NS}.show`,
	follow: `${NS}.follow`,
	/** What one of a group's roles can do here, keyed by the role's ID, in Local Network's space under the group. */
	role: `${NS}.role`,
	/** Someone in a performer's, party's or venue's space, with their role and capabilities. */
	person: `${NS}.people.person`,
	invite: `${NS}.people.invite`,
	inviteLink: `${NS}.people.link`,
	joinRequest: `${NS}.people.request`,
	/** Whether staff list a performer, party or venue in the directory, in its space. */
	listingStatus: `${NS}.listing.status`,
	/** A listed act's, party's or venue's directory listing, in the root's public repo. */
	listing: `${NS}.listing`,
	/** A person's profile and the sections they turned on, in their own repo. */
	profile: `${NS}.profile`,
	/** That staff list a DJ's profile in the directory, keyed by their DID, in the root's public repo. */
	listingProfile: `${NS}.listing.profile`,
	/** Who a performer's space is for, an act or a DJ, written by the root at the key `self`. */
	performer: `${NS}.performer`,
	/** Who did something for a party or venue, written by the root into that identity's space. */
	attribution: `${NS}.attribution`,
	/** A performer's private booking details, written by the root into its booking details space. */
	performerDetails: `${NS}.performer.details`,
	/** Where an old `/projects/<slug>` page went, keyed by that slug, in the root's public repo. */
	performerFormerly: `${NS}.performer.formerly`,
	/** A DJ a lineup names who has no profile here yet, in the root's public repo. */
	performerUnclaimed: `${NS}.performer.unclaimed`,
	/** A city's point for nearby search, keyed by the city, in the root's public repo. */
	city: `${NS}.city`,
	/** A real place events happen, written by the root at the key `self` in the venue's space. */
	venue: `${NS}.venue`,
	/** Someone a venue doesn't take events, relationships or inquiries from, written by the root into its own public repo. */
	venueBlock: `${NS}.venue.block`,
	/** That a venue confirms an event naming it, written by the root into the venue's space. */
	venueApproval: `${NS}.venue.approval`,
	/** A night a party puts on, written by the root into the party's space. */
	event: `${NS}.event`,
	/** A named night or series and what its page shows, written by the root at the key `self` in the party's space. */
	party: `${NS}.party`
} as const;

/**
 * The lexicon-community calendar event a show is, and a published public party event's copy in the root's repo, so
 * other calendar apps can read them.
 */
export const CALENDAR_EVENT = 'community.lexicon.calendar.event' as const;

/** The lexicon-community RSVP a guest answers a calendar event with, in their own repo. */
export const CALENDAR_RSVP = 'community.lexicon.calendar.rsvp' as const;

/** Bluesky's verification, which the root account issues to vouch that an account is who it says it is. */
export const VERIFICATION = 'app.bsky.graph.verification' as const;

/** Bluesky's profile record, where an account's display name lives. */
export const BSKY_PROFILE = 'app.bsky.actor.profile' as const;

/** Bluesky's follow record, which press kits' "people you follow" audience reads. */
export const BSKY_FOLLOW = 'app.bsky.graph.follow' as const;

/** Keytrace's record of a proof that its owner controls an account or a site. */
export const KEYTRACE_CLAIM = 'dev.keytrace.claim' as const;

/**
 * Queries served by the directory, the HappyView AppView that indexes listed DJs, their DJ records, press kits and
 * shows, follows, and RSVPs to party events.
 */
export const DIRECTORY = {
	searchPerformers: `${NS}.directory.searchPerformers`,
	matchPerformers: `${NS}.directory.matchPerformers`,
	getStats: `${NS}.directory.getStats`,
	getSets: `${NS}.directory.getSets`,
	listSets: `${NS}.directory.listSets`,
	listShows: `${NS}.directory.listShows`,
	getShows: `${NS}.directory.getShows`,
	getFollowStatus: `${NS}.directory.getFollowStatus`,
	getRsvpStatus: `${NS}.directory.getRsvpStatus`,
	getCharts: `${NS}.directory.getCharts`,
	getArtist: `${NS}.directory.getArtist`,
	searchArtists: `${NS}.directory.searchArtists`,
	getRecords: `${NS}.directory.getRecords`,
	listRecords: `${NS}.directory.listRecords`,
	listProofs: `${NS}.directory.listProofs`
} as const;

/**
 * The directory procedure this app answers itself rather than HappyView (it needs the app's HappyView API key): has
 * HappyView read a caller's locallibrary records again.
 */
export const REQUEST_INDEX = `${NS}.directory.requestIndex` as const;

/** The website's own method that tells a caller which feature flags are on for it. */
export const GET_FLAGS = `${NS}.flags.getFlags` as const;

export const SPACE_TYPE = {
	audit: `${NS}.space.audit`,
	moderation: `${NS}.space.moderation`,
	staff: `${NS}.space.staff`,
	booking: `${NS}.space.booking`,
	planner: `${NS}.space.planner`,
	epk: `${NS}.space.epk`,
	epkRequests: `${NS}.space.epkRequests`,
	backstage: `${NS}.space.backstage`,
	performer: `${NS}.space.performer`,
	party: `${NS}.space.party`,
	venue: `${NS}.space.venue`,
	bookingDetails: `${NS}.space.bookingDetails`
} as const;

export type SpaceType = (typeof SPACE_TYPE)[keyof typeof SPACE_TYPE];

/** The Atmosphere groups spaces and records the site reads, as lexicons/network.json pins them (ADR 0022). */
export const ATGRP = {
	/** A group's public face, at the key `self`. */
	meta: 'org.atgrp.meta',
	/** A group's roster and roles, readable by its members, at the key `self`. */
	members: 'org.atgrp.members',
	/** A member's roles, keyed by the member's DID, in the members space. */
	membership: 'org.atgrp.membership',
	/** A role and its group-wide grants, keyed by role ID, in the members space. */
	role: 'org.atgrp.role'
} as const;

/** Space keys for the singleton spaces anchored on the root account. */
export const ROOT_SPACE_KEY = 'main' as const;

/** The private part of a press kit's single record key in its space. */
export const EPK_CONTENT_KEY = 'self' as const;

/** Space key for personal spaces anchored on a user's own DID. */
export const SELF_SPACE_KEY = 'self' as const;

/** The OAuth permission set (`include:`) the app requests: its space writes, in one consent line. */
export const PERMISSIONS = `${NS}.permissions` as const;
