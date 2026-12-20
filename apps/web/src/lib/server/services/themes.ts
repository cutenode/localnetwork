import { COLLECTION } from '#lib/nsid.ts';
import { parseThemeCode } from '#lib/theme/code.ts';
import { lookFromTheme, type Misfit, themeFromLook } from '#lib/theme/record.ts';
import { contrastProblems, type Look } from '#lib/theme/theme.ts';
import { noteSentence, problemSentence } from '#lib/theme/words.ts';
import type { ProfileRecord, Viewer } from '#lib/types.ts';
import { type JsonRecord, type RepoClient, type StoredRecord, xrpcErrorName } from '../atproto/repo-client';
import { isValidRecord, validateRecord } from '../atproto/lexicons';
import { type Core, UserError } from '../core';
import { nowIso } from '../db';
import type { IndexedRepo } from '../happyview/indexed';
import { writeOwn } from './own-repo';
import { actorRole } from './requests';

const REAUTH = 'Sign in again to change your look';

/**
 * Each write's audit summary, and what it says when the profile changed since the editor opened. A reload loses typed
 * code, so publish says to take it along.
 */
const WRITES = {
	publish: {
		summary: 'Published a look on their profile',
		stale: 'Your profile changed since you opened this. Copy your code, reload, then paste it back to publish.'
	},
	remove: {
		summary: 'Took the look off their profile',
		stale: 'Your profile changed since you opened this. Reload, then remove the look again.'
	}
};

/**
 * What the Look editor opens on: the look on the owner's profile (null for the site's look), and their profile's CID,
 * which publishing swaps on. Null without a profile to put a look on.
 */
export type LookEditorData = { current: Look | null; profileCid: string; misfit: Misfit };

/** The theme on a profile as written, or none when the record doesn't fit its lexicon, since anyone can write one. */
const themeOf = (profile: StoredRecord) =>
	isValidRecord<ProfileRecord>(COLLECTION.profile, profile.value) ? profile.value.theme : undefined;

function misfitOf(record: JsonRecord): Misfit {
	const { theme, ...rest } = record;

	if (isValidRecord(COLLECTION.profile, record)) return null;

	return theme !== undefined && isValidRecord(COLLECTION.profile, rest) ? 'look' : 'record';
}

/**
 * Owners' looks for their pages: the inline `theme` on their profile (`computer.localnetwork.defs#theme`, LOC-1220).
 * The editor reads and writes it with the owner's own session, since it needs the profile their repo has now, not what
 * the directory has indexed.
 */
export class ThemeService {
	constructor(
		private readonly core: Core,
		private readonly repos: Pick<IndexedRepo, 'awaitWrite'>
	) {}

	/** What the Look editor opens on for `did`, null without a profile, or `reauth` when their session has run out. */
	async editor(did: string): Promise<LookEditorData | null | 'reauth'> {
		const client = await this.core.userClient(did);

		if (!client) return 'reauth';

		const profile = await ownProfile(client);

		if (!profile) return null;

		const theme = themeOf(profile);

		return { current: theme ? lookFromTheme(theme) : null, profileCid: profile.cid, misfit: misfitOf(profile.value) };
	}

	/**
	 * Publishes the look `code` describes as the theme on `actor`'s profile, keeping what the old one was copied from.
	 * Refuses code with errors, a pair that doesn't reach its contrast, and a profile that changed since `swap`.
	 */
	async publish(actor: Viewer, input: { code: string; swap: string }): Promise<void> {
		const { look, notes } = parseThemeCode(input.code);
		const error = notes.find((note) => note.kind === 'error');

		if (error) throw new UserError(`Fix the code first. ${noteSentence(error)}.`);

		const problems = contrastProblems(look);

		if (problems.length) {
			const both = Boolean(look.dark && look.light);

			throw new UserError(`${problemSentence(problems[0], both)}. Fix it before publishing.`);
		}

		await this.write(actor, input.swap, 'publish', (profile) => ({
			...profile.value,
			theme: themeFromLook(look, themeOf(profile)?.basedOn)
		}));
	}

	/** Takes the theme off `actor`'s profile, so their pages go back to the site's look. Refuses a profile changed since `swap`. */
	async remove(actor: Viewer, swap: string): Promise<void> {
		await this.write(actor, swap, 'remove', ({ value: { theme: _theme, ...rest } }) => rest);
	}

	/**
	 * Writes the profile `change` makes of `actor`'s, with their own session, over the version at `swap`, and audits it
	 * as a profile save, the way ProfileService does for every other write to that record.
	 */
	private async write(
		actor: Viewer,
		swap: string,
		kind: keyof typeof WRITES,
		change: (profile: StoredRecord) => JsonRecord
	) {
		const written = await writeOwn(this.core, actor.did, REAUTH, async (client) => {
			const profile = await ownProfile(client);

			if (!profile) throw new UserError('Set up your profile first, then give it a look.', 409);

			if (profile.cid !== swap) throw new UserError(WRITES[kind].stale, 409);

			const record = validateRecord(COLLECTION.profile, { ...change(profile), updatedAt: nowIso() });

			try {
				const ref = await client.putRecord({
					collection: COLLECTION.profile,
					rkey: 'self',
					record,
					swapRecord: swap
				});

				// The profile's pages read it from the directory, so they show the new look once it has the write.
				await this.repos.awaitWrite(actor.did, COLLECTION.profile, 'self', ref.cid);

				return ref;
			} catch (cause) {
				// The profile changed between reading and writing.
				if (xrpcErrorName(cause) === 'InvalidSwap') throw new UserError(WRITES[kind].stale, 409);
				throw cause;
			}
		});

		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'profile.save',
			subject: written.uri,
			subjectKind: 'account',
			summary: WRITES[kind].summary,
			details: { cid: written.cid }
		});
	}
}

// This reads the owner's own repo with their own session, for the editor and the write that follows it, which need
// what the repo has now (see no-direct-pds-read).
const ownProfile = (client: RepoClient): Promise<StoredRecord | null> =>
	// ast-grep-ignore: no-direct-pds-read
	client.getRecord({ collection: COLLECTION.profile, rkey: 'self' });
