import { createHash } from 'node:crypto';
import type { EventCardProps } from '#lib/og/cards/EventCard.svelte';
import type { ListCardProps } from '#lib/og/cards/list.ts';
import type { SetCardProps } from '#lib/og/cards/SetCard.svelte';
import type { SpaceCardProps } from '#lib/og/cards/SpaceCard.svelte';
import type { CardColors, PerformerTeam } from '#lib/types.ts';
import type { ListPage } from './list-cards';

/** Where a DJ's cards live: by their DID. */
const performerBase = (ref: PerformerTeam['ref']) => `/og/dj/${ref.did}`;

/**
 * The version that names a card drawn from more than one record (a set and its DJ's profile, a venue and its events): a
 * hash of what it shows (its props, and the blob of a picture it draws from a record), so a change to any of them makes
 * a new address.
 */
export const versionOf = (shown: {
	props:
		| Omit<SetCardProps, 'avatar'>
		| Omit<SpaceCardProps, 'picture'>
		| (Omit<EventCardProps, 'cover' | 'lineup'> & { lineup: string[]; colors?: CardColors })
		| { cid: string; clip: number }
		| { card: string; clip: number };
	avatar?: string | null;
}) => createHash('sha256').update(JSON.stringify(shown)).digest('hex').slice(0, 24);

/**
 * Where each card lives. A card drawn from a record carries the record's CID, so one address always shows the same card
 * and can be cached for good; an edit makes a new address.
 */
export const cardPaths = {
	/** `cid` is the version of the DJ's profile. Their next gig changes apart from it, so the card is drawn hourly. */
	performer: (ref: PerformerTeam['ref'], cid: string) => `${performerBase(ref)}/${cid}.png`,
	/** The mix lives in the performer's record, so that record's CID names its version. */
	mix: (ref: PerformerTeam['ref'], n: number, cid: string) => `${performerBase(ref)}/mixes/${n}/${cid}.png`,
	/** A set's card draws from the DJ's profile too, so a hash of what it shows names its version (set-card.ts). */
	set: (did: string, rkey: string, version: string) => `/og/dj/${did}/sets/${rkey}/${version}.png`,
	/** A DJ who hasn't claimed their page, by their record in the root's repo. */
	unclaimedDj: (dj: { rkey: string; cid: string }) => `/og/unclaimed-dj/${dj.rkey}/${dj.cid}.png`,
	/** A press kit's key is the root's. */
	pressKit: (epk: { rkey: string; cid: string }) => `/og/press-kit/${epk.rkey}/${epk.cid}.png`,
	/** A venue's and a party's cards draw their events too, so a hash of what they show names them (space-cards.ts). */
	venue: (key: string, version: string) => `/og/venue/${key}/${version}.png`,
	party: (key: string, version: string) => `/og/party/${key}/${version}.png`,
	/** An event's, under its party's key as its page is, named by a hash of what it shows (event-card.ts). */
	event: (key: string, rkey: string, version: string) => `/og/party/${key}/${rkey}/${version}.png`,
	artist: (mbid: string) => `/og/artist/${mbid}.png`,
	/** A list page's (list-cards.ts), drawn hourly from what it lists then. */
	list: (page: ListPage) => `/og/list/${page}.png`,
	site: '/og/site.png'
};

/** Goes up whenever clips are drawn or encoded differently, so every clip gets a new address. */
export const CLIP_VERSION = 2;

/** Where each link-preview clip lives (clips.ts), named by what it shows and CLIP_VERSION. */
export const clipPaths = {
	mix: (ref: PerformerTeam['ref'], n: number, cid: string) =>
		`${performerBase(ref)}/mixes/${n}/${versionOf({ props: { cid, clip: CLIP_VERSION } })}.mp4`,
	/** A list page's loop (list-loop.ts), named by a hash of what its card shows. */
	list: (page: ListPage, props: ListCardProps) =>
		`/og/list/${page}/${versionOf({ props: { card: JSON.stringify(props), clip: CLIP_VERSION } })}.mp4`,
	/**
	 * A card's loop (loops.ts), named by a hash of what the card shows (`card`, its props as JSON): under its DJ's address when
	 * it's theirs, so it goes with their account as their cards do.
	 */
	loop: (did: string | null, card: string) =>
		`${did ? `/og/dj/${did}` : '/og'}/loops/${versionOf({ props: { card, clip: CLIP_VERSION } })}.mp4`
};
