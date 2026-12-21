import { XRPCError } from '@atproto/api';
import type { JsonObject } from '@atproto/lex-json';
import { z } from 'zod';
import { writerLangs } from '#lib/locale.ts';
import { BSKY_PROFILE, COLLECTION } from '#lib/nsid.ts';
import type {
	BasicsSection,
	BlobRefJson,
	PerformerSection,
	ProfileRecord,
	ProfileView,
	PromoterSection,
	Viewer
} from '#lib/types.ts';
import { validateRecord } from '../atproto/lexicons';
import { type Core, ForbiddenError, UserError } from '../core';
import { nowIso } from '../db';
import type { Section } from '../forms/profile';
import type { Upload } from '../forms/sections';
import { editedLangs, sectionsText } from '../langs';
import type { IndexedRepo } from '../happyview/indexed';
import { AVATAR_TYPES } from '../images';
import type { PlyrClient } from '../plyr';
import { withRecordings } from './mix-recordings';
import { writeOwn } from './own-repo';
import { actorRole } from './requests';
import type { SetService } from './sets';

const REAUTH = 'Sign in again to save your profile';

/**
 * Refused because the account's own profile doesn't have a section on: only a DJ (the performer sections) can be an
 * act's member, and only a promoter can send an inquiry or keep a planner. Pages that offer the action show how to
 * turn it on instead.
 */
export class SectionOffError extends ForbiddenError {
	constructor(message: string) {
		super(message);
		this.name = 'SectionOffError';
	}
}

export const profileUri = (did: string) => `at://${did}/${COLLECTION.profile}/self`;

const blob = z.object({
	$type: z.literal('blob'),
	ref: z.object({ $link: z.string() }),
	mimeType: z.string(),
	size: z.number().int().nonnegative()
});

const bskyProfile = z.object({
	displayName: z.string().trim().min(1).optional(),
	description: z.string().trim().min(1).optional(),
	pronouns: z.string().trim().min(1).optional(),
	avatar: blob.optional()
});

/** Checks a profile the directory served against the profile lexicon. */
function assertProfileRecord(value: JsonObject): asserts value is JsonObject & ProfileRecord {
	validateRecord(COLLECTION.profile, value);
}

/**
 * What a profile takes from someone's Bluesky profile: its name, bio and picture when they first make one, and the
 * pronouns it always shows.
 */
export type BlueskyPrefill = { name?: string; bio?: string; pronouns?: string; avatar?: BlobRefJson };

/**
 * What saving a profile writes: the sections that are on (a section left out is turned off, and what was in it goes),
 * what happens to the avatar, tracklists to upload for the performer section's mixes (by position), and the version of
 * the profile the form was opened on (null for a new one), so a change made elsewhere since isn't overwritten.
 */
export type ProfileInput = {
	basics: Omit<BasicsSection, 'avatar'>;
	performer?: PerformerSection;
	promoter?: PromoterSection;
	/** The name they play under, which only a profile with the performer section keeps. */
	alias?: string;
	/** Take inquiries, which only a profile with the performer section keeps. */
	takesInquiries?: boolean;
	avatar: { upload: Upload } | { blob: BlobRefJson } | 'keep' | 'remove';
	tracklists?: (Upload | undefined)[];
	swap: string | null;
};

/**
 * People's profiles (`computer.localnetwork.profile`), read from what HappyView indexed
 * (happyview/src/lexicons/computer/localnetwork/profile.index.ts keeps every account's) and written to the account's
 * own repo with its session. A HappyView that's down throws its HappyViewError, which pages show as the directory not
 * answering, since reading it as no profile would show a 404. A record that doesn't match the lexicon is logged and
 * read as none.
 */
export class ProfileService {
	constructor(
		private readonly core: Core,
		private readonly repos: IndexedRepo,
		/** Checks the sets mixes newly link. */
		private readonly sets: Pick<SetService, 'assertLinkable'>,
		/** Finds the records of plyr.fm tracks that mixes link; without it, only recordings already published stay. */
		private readonly plyr?: PlyrClient
	) {}

	/**
	 * `did`'s profile, or null when the directory has none it can show. With `reread`, a profile the directory doesn't
	 * have is read again from the account's repo first, for a decision that can't wait for Jetstream to bring it.
	 */
	async get(did: string, options: { reread?: boolean } = {}): Promise<ProfileView | null> {
		const found = options.reread
			? await this.repos.getRecordOrReindex(did, COLLECTION.profile, 'self', { strict: true })
			: await this.repos.getRecord(did, COLLECTION.profile, 'self', { strict: true });

		return found && this.toView(did, found.uri, found.cid, found.value);
	}

	/** Whether `did`'s profile has `section` on, as the directory has it, which saving a profile waits for. */
	async hasSection(did: string, section: Section): Promise<boolean> {
		return !!(await this.get(did))?.record[section];
	}

	/** Refuses `did` with `refusal` unless their profile has `section` on (see SectionOffError). */
	async requireSection(did: string, section: Section, refusal: string): Promise<void> {
		if (await this.hasSection(did, section)) return;
		this.core.logger.info('refused: their profile has a section off', { did, section });

		throw new SectionOffError(refusal);
	}

	/** The profiles the directory has of `dids` it can show, by DID, in as few lookups as it takes. */
	async many(dids: string[]): Promise<Map<string, ProfileView>> {
		const found = await this.repos.getRecords(dids.map(profileUri), { strict: true });

		const views = dids.flatMap((did) => {
			const record = found.get(profileUri(did));

			return (record && this.toView(did, record.uri, record.cid, record.value)) ?? [];
		});

		return new Map(views.map((view) => [view.did, view]));
	}

	/** A profile the directory served, as `did`'s, or null (logged) when it doesn't match the lexicon. */
	toView(did: string, uri: string, cid: string, record: JsonObject): ProfileView | null {
		try {
			assertProfileRecord(record);
		} catch (error) {
			// Only for a record that doesn't fit: validateRecord throws nothing but RecordValidationError.
			this.core.logger.warn('skipping an invalid profile', { err: error, uri });

			return null;
		}

		const avatar = record.basics.avatar?.ref.$link;

		return { did, uri, cid, record, avatarUrl: avatar ? `/media/${did}/${avatar}` : null };
	}

	/**
	 * The display name and pronouns `did` set on Bluesky, for their pages, and nothing else from the profile. Only the
	 * directory is asked; a public page never asks the account's own PDS. A directory that's down reads as neither.
	 */
	async bluesky(did: string): Promise<{ name: string | null; pronouns: string | null }> {
		const found = bskyProfile.safeParse((await this.repos.getRecord(did, BSKY_PROFILE, 'self'))?.value).data;

		return { name: found?.displayName ?? null, pronouns: found?.pronouns ?? null };
	}

	/**
	 * What `did`'s own Bluesky profile offers their profile here: its display name, description and picture for their
	 * first one (the picture's blob is already in their repo, so the profile can point at it without uploading it
	 * again), and the pronouns the form shows. Null without a session or a Bluesky profile.
	 */
	async blueskyPrefill(did: string): Promise<BlueskyPrefill | null> {
		const client = await this.core.userClient(did);

		if (!client) return null;

		try {
			// Their own Bluesky profile, read from their own repo with their session for the profile form, so it's current
			// and has the description and picture, which the directory's profile gate drops.
			// ast-grep-ignore: no-direct-pds-read
			const found = await client.getRecord({ collection: BSKY_PROFILE, rkey: 'self' });
			const parsed = bskyProfile.safeParse(found?.value).data;

			if (!parsed) return null;
			const avatar = parsed.avatar && AVATAR_TYPES.has(parsed.avatar.mimeType) ? parsed.avatar : undefined;

			return { name: parsed.displayName?.slice(0, 64), bio: parsed.description, pronouns: parsed.pronouns, avatar };
		} catch (error) {
			this.core.logger.info("couldn't read the account's Bluesky profile", { err: error, did });

			return null;
		}
	}

	/**
	 * Sets the pronouns on `did`'s Bluesky profile, or clears them, keeping the rest of it as it is. An update write, so
	 * the session needs only SCOPES.bskyProfile, and someone without a Bluesky profile can't get one from here.
	 */
	async saveBlueskyPronouns(did: string, pronouns: string | undefined): Promise<void> {
		await writeOwn(this.core, did, 'Sign in again to change your pronouns', async (client) => {
			// Their own record, read back to change one field of it.
			// ast-grep-ignore: no-direct-pds-read
			const found = await client.getRecord({ collection: BSKY_PROFILE, rkey: 'self' });

			if (!found) throw new UserError('Set up a Bluesky profile to add pronouns', 409);
			const { pronouns: _, ...rest } = found.value;
			const record = { ...rest, ...(pronouns && { pronouns }) };
			await client.applyWrites([{ action: 'update', collection: BSKY_PROFILE, rkey: 'self', record }]);
		});

		this.core.logger.info('changed the pronouns on a Bluesky profile', { did });
		// Their pages read the pronouns from the directory, so it reads the change now.
		await this.repos.reindex(did, BSKY_PROFILE);
	}

	/**
	 * Saves `actor`'s profile to their own repo, once the sets its mixes newly link check out and its plyr.fm mixes point
	 * at their tracks' records (see withRecordings), and waits for the directory to serve it.
	 */
	async save(actor: Viewer, input: ProfileInput): Promise<void> {
		const existing = await this.get(actor.did);

		if ((existing?.cid ?? null) !== input.swap)
			throw new UserError('Your profile changed since you opened it. Reload to see the latest, then save again.', 409);

		const published = existing?.record.performer;

		if (input.performer) await this.sets.assertLinkable(input.performer, published, [actor.did]);

		const section = input.performer && (await withRecordings(input.performer, published, [actor.did], this.plyr));

		const ref = await writeOwn(this.core, actor.did, REAUTH, async (client) => {
			const avatar =
				input.avatar === 'remove'
					? undefined
					: input.avatar === 'keep'
						? existing?.record.basics.avatar
						: 'upload' in input.avatar
							? await client.uploadBlob(input.avatar.upload.bytes, input.avatar.upload.mimeType)
							: input.avatar.blob;

			let performer = section;

			if (performer?.mixes && input.tracklists?.some(Boolean)) {
				const mixes = await Promise.all(
					performer.mixes.map(async (mix, index) => {
						const upload = input.tracklists?.[index];

						return upload ? { ...mix, tracklist: await client.uploadBlob(upload.bytes, upload.mimeType) } : mix;
					})
				);

				performer = { ...performer, mixes };
			}

			const now = nowIso();

			const record = validateRecord(COLLECTION.profile, {
				basics: avatar ? { ...input.basics, avatar } : input.basics,
				...(performer && { performer }),
				...(input.promoter && { promoter: input.promoter }),
				...(performer && input.alias && { alias: input.alias }),
				...(performer && input.takesInquiries && { takesInquiries: true }),
				// The look their pages use is set from the Look editor, so a profile save keeps it.
				...(existing?.record.theme && { theme: existing.record.theme }),
				...editedLangs(
					sectionsText(input.basics, performer),
					existing && {
						text: sectionsText(existing.record.basics, existing.record.performer),
						langs: existing.record.langs
					},
					writerLangs()
				),
				createdAt: existing?.record.createdAt ?? now,
				updatedAt: now
			});

			try {
				return await client.putRecord({ collection: COLLECTION.profile, rkey: 'self', record, swapRecord: input.swap });
			} catch (error) {
				if (error instanceof XRPCError && error.error === 'InvalidSwap')
					throw new UserError(
						'Your profile changed since you opened it. Reload to see the latest, then save again.',
						409
					);
				throw error;
			}
		});

		await this.repos.awaitWrite(actor.did, COLLECTION.profile, 'self', ref.cid);
		// The directory keeps someone's Bluesky profile, for the pronouns their page shows, once they have a profile here,
		// so it's read now rather than at their next change on Bluesky.
		void this.repos.reindex(actor.did, BSKY_PROFILE);

		const sections = (record: { performer?: unknown; promoter?: unknown } | undefined) =>
			[record?.performer && 'performer', record?.promoter && 'promoter'].filter(Boolean).join(', ') || undefined;

		await this.core.audit.record({
			actor: actor.did,
			actorRole: actorRole(actor),
			action: 'profile.save',
			subject: ref.uri,
			subjectKind: 'account',
			summary: existing ? 'Updated their profile' : 'Set up their profile',
			changes: [{ field: 'sections', before: sections(existing?.record), after: sections(input) }],
			details: { cid: ref.cid }
		});
	}
}
