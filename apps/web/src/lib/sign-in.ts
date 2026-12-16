/**
 * What signing in lets Local Network do, in plain words, for "How signing in works". Each line names the collections,
 * spaces or `blob` it stands for (`covers`), and a test checks every scope the app may ask for
 * (src/lib/server/atproto/oauth.ts) is covered, so a new scope can't go unexplained.
 */
export const CAN: { text: string; covers: string[] }[] = [
	{
		text: 'Keep your profile and sets up to date',
		covers: ['computer.localnetwork.profile', 'computer.localnetwork.dj.set']
	},
	{
		text: "Post your shows, follows and the events you're going to",
		covers: [
			'computer.localnetwork.show',
			'community.lexicon.calendar.event',
			'community.lexicon.calendar.rsvp',
			'computer.localnetwork.follow'
		]
	},
	{ text: 'Upload photos and tracklists', covers: ['blob'] },
	{
		text: 'Keep your inquiries, requests, drafts and planner where only the people involved can read them',
		covers: [
			'computer.localnetwork.space.performer',
			'computer.localnetwork.space.booking',
			'computer.localnetwork.space.moderation',
			'computer.localnetwork.space.epkRequests',
			'computer.localnetwork.space.planner',
			'computer.localnetwork.space.backstage'
		]
	},
	{ text: 'Log the changes you make here', covers: ['computer.localnetwork.space.audit'] },
	{ text: 'Post a bug report, only when you send one', covers: ['app.userinput.discussion'] },
	{ text: 'Change the pronouns on your Bluesky profile, only when you edit them', covers: ['app.bsky.actor.profile'] },
	{ text: 'See your email address, only if you turn on email', covers: ['account:email', 'transition:email'] }
];

/**
 * What a member signing in as an act, party or venue lets Local Network do for the group, the same way, for where they
 * sign in as one. The group's host asks for these on its own consent screen, kept to what the member's roles allow.
 * Only the test that every scope is explained reads it until the group pages show it. @internal
 */
export const CAN_AS_GROUP: { text: string; covers: string[] }[] = [
	{ text: "See the group's profile, members and roles", covers: ['org.atgrp.meta', 'org.atgrp.members'] },
	{
		text: "Keep the group's pages, people and drafts on Local Network",
		covers: [
			'computer.localnetwork.space.performer',
			'computer.localnetwork.space.party',
			'computer.localnetwork.space.venue'
		]
	},
	{
		text: "Post the group's shows, press kits and events",
		covers: ['computer.localnetwork.show', 'computer.localnetwork.epk', 'community.lexicon.calendar.event']
	}
];

/** What it never gets: none of the scopes reach the account itself, or other apps' records beyond the lines above. */
export const CANNOT = [
	'See your password',
	'Change your email, handle or password',
	'Delete your account',
	'Post, like or message on Bluesky'
];
