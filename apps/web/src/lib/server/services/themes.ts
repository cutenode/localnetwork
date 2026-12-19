import { XRPCError } from '@atproto/api';
import type { JsonObject } from '@atproto/lex-json';
import { TID } from '@atproto/common-web';
import { z } from 'zod';
import { COLLECTION } from '#lib/nsid.ts';
import { parseThemeCode, readColour, tidyName } from '#lib/theme/code.ts';
import {
	contrastProblems,
	CORNERS,
	DISPLAY_FONTS,
	type Look,
	type Palette,
	requiredRoles,
	ROLES,
	SCHEMES
} from '#lib/theme/theme.ts';
import { noteSentence, problemSentence } from '#lib/theme/words.ts';
import type { Viewer } from '#lib/types.ts';
import { recordCid, type RepoClient, type StoredRecord } from '../atproto/repo-client';
import { validateRecord } from '../atproto/lexicons';
import { type Core, UserError } from '../core';
import { nowIso } from '../db';
import type { IndexedRepo } from '../happyview/indexed';
import { writeOwn } from './own-repo';

const REAUTH = 'Sign in again to change your look';

const STALE = 'Your profile changed since you opened this. Reload to see the latest, then publish again.';

/** One of the owner's theme records, read back as a look. */
export type SavedLook = { rkey: string; look: Look };

/**
 * What the Look editor opens on: the owner's saved looks, the one their profile uses (its record key, or null for the
 * site's look), and their profile's CID, which publishing swaps on. Null without a profile to put a look on.
 */
export type LookEditorData = { saved: SavedLook[]; current: string | null; profileCid: string };

/** A color as anyone might have written it: the reader decides what it is. */
const loose = z.string().optional().catch(undefined);

const writtenPalette = z.object({
	background: loose,
	text: loose,
	accent: loose,
	onAccent: loose,
	surface: loose,
	border: loose,
	textMuted: loose,
	accentSoft: loose,
	art: loose
});

/**
 * A theme record as written, each field kept only where it has the type the lexicon gives it. Anyone can write a record
 * by hand, so a field that doesn't fit is dropped rather than the whole record refused.
 */
const writtenTheme = z.object({
	name: z.string().catch(''),
	description: z.string().optional().catch(undefined),
	defaultScheme: z.enum(SCHEMES).optional().catch(undefined),
	dark: writtenPalette.optional().catch(undefined),
	light: writtenPalette.optional().catch(undefined),
	displayFont: z.enum(DISPLAY_FONTS).optional().catch(undefined),
	corners: z.enum(CORNERS).optional().catch(undefined),
	basedOn: z.object({ uri: z.string(), cid: z.string() }).optional().catch(undefined),
	createdAt: z.string().optional().catch(undefined)
});

type WrittenTheme = z.infer<typeof writtenTheme>;

/** The theme a profile points at, as far as the editor needs it. */
const profileTheme = z.object({ theme: z.object({ uri: z.string() }).optional().catch(undefined) });

/** A palette from a record, each color as the reader stores it, and the required roles filled in where it left them out. */
function paletteOf(written: WrittenTheme['dark']): Palette | undefined {
	if (!written) return undefined;

	const colors = ROLES.flatMap((role) => {
		const raw = written[role];
		const read = raw === undefined ? null : readColour(raw);

		return read && 'hex' in read ? [[role, read.hex] as const] : [];
	});

	const given: Partial<Palette> = Object.fromEntries(colors);

	return given.background ? requiredRoles({ ...given, background: given.background }) : undefined;
}

/**
 * A theme record as a look the editor can open, or null when it has no palette with a background. What doesn't fit is
 * left out rather than refused.
 */
export function lookOf(record: JsonObject): Look | null {
	const written = writtenTheme.parse(record);
	const dark = paletteOf(written.dark);
	const light = paletteOf(written.light);

	if (!dark && !light) return null;

	const wanted = written.defaultScheme ?? 'dark';
	const defaultScheme = (wanted === 'dark' ? dark : light) ? wanted : dark ? 'dark' : 'light';

	return {
		name: tidyName(written.name),
		defaultScheme,
		...(dark && { dark }),
		...(light && { light }),
		...(written.displayFont && { displayFont: written.displayFont }),
		...(written.corners && { corners: written.corners })
	};
}

/**
 * Owners' looks for their pages (`computer.localnetwork.theme`, LOC-1220), in their own repo, and the `theme` on their
 * profile that points at one. The editor reads and writes them with the owner's own session: it needs what their repo
 * has now, not what the directory has indexed, and HappyView doesn't index themes.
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

		const [profile, records] = await Promise.all([ownProfile(client), ownThemes(client)]);

		if (!profile) return null;

		const saved = records.flatMap((record) => {
			const look = lookOf(record.value);

			return look ? [{ rkey: rkeyOf(record.uri), look }] : [];
		});

		const { theme } = profileTheme.parse(profile.value);
		const current = saved.find((entry) => theme?.uri === `at://${did}/${COLLECTION.theme}/${entry.rkey}`);

		return { saved, current: current?.rkey ?? null, profileCid: profile.cid };
	}

	/**
	 * Publishes the look `code` describes to `actor`'s repo and points their profile at it, in one write. With `rkey` it
	 * replaces that look of theirs (keeping when it was made and what it was copied from), otherwise it adds a new one.
	 * Refuses code with errors, a pair that doesn't reach its contrast, and a profile that changed since `swap`.
	 */
	async publish(actor: Viewer, input: { code: string; rkey: string | null; swap: string }): Promise<{ uri: string }> {
		const { look, notes } = parseThemeCode(input.code);
		const error = notes.find((note) => note.kind === 'error');

		if (error) throw new UserError(`Fix the code first. ${noteSentence(error)}.`);

		const problems = contrastProblems(look);

		if (problems.length) {
			const both = Boolean(look.dark && look.light);

			throw new UserError(`${problemSentence(problems[0], both)}. Fix it before publishing.`);
		}

		if (input.rkey !== null && !/^[0-9A-Za-z.\-_:~]{1,512}$/.test(input.rkey))
			throw new UserError('That look isn’t one of yours');

		const uri = await writeOwn(this.core, actor.did, REAUTH, async (client) => {
			const [profile, existing] = await Promise.all([
				ownProfile(client),
				input.rkey === null ? null : ownTheme(client, input.rkey)
			]);

			if (!profile) throw new UserError('Set up your profile first, then give it a look.', 409);

			if (profile.cid !== input.swap) throw new UserError(STALE, 409);

			if (input.rkey !== null && !existing)
				throw new UserError('That look isn’t there any more. Reload and try again.', 409);

			const now = nowIso();
			const kept = existing ? writtenTheme.parse(existing.value) : null;

			const theme = validateRecord(COLLECTION.theme, {
				name: look.name,
				...(kept?.description !== undefined && { description: kept.description }),
				defaultScheme: look.defaultScheme,
				...(look.dark && { dark: look.dark }),
				...(look.light && { light: look.light }),
				...(look.displayFont && { displayFont: look.displayFont }),
				...(look.corners && { corners: look.corners }),
				...(kept?.basedOn && { basedOn: kept.basedOn }),
				createdAt: kept?.createdAt ?? now,
				updatedAt: now
			});

			const rkey = input.rkey ?? TID.nextStr();
			const ref = { uri: `at://${actor.did}/${COLLECTION.theme}/${rkey}`, cid: await recordCid(theme) };
			const record = validateRecord(COLLECTION.profile, { ...profile.value, theme: ref, updatedAt: now });

			try {
				await client.applyWrites([
					{ action: existing ? 'update' : 'create', collection: COLLECTION.theme, rkey, record: theme },
					{ action: 'update', collection: COLLECTION.profile, rkey: 'self', record }
				]);
			} catch (cause) {
				// The profile or look went away between reading and writing.
				if (cause instanceof XRPCError && cause.error === 'InvalidRequest') throw new UserError(STALE, 409);
				throw cause;
			}

			// The profile's pages read it from the directory, so they show the new look once it has the write.
			await this.repos.awaitWrite(actor.did, COLLECTION.profile, 'self', await recordCid(record));

			return ref.uri;
		});

		return { uri };
	}
}

const rkeyOf = (uri: string) => uri.slice(uri.lastIndexOf('/') + 1);

// These read the owner's own repo with their own session, for the editor and the write that follows it, which need
// what the repo has now (see no-direct-pds-read).
const ownProfile = (client: RepoClient): Promise<StoredRecord | null> =>
	// ast-grep-ignore: no-direct-pds-read
	client.getRecord({ collection: COLLECTION.profile, rkey: 'self' });

const ownTheme = (client: RepoClient, rkey: string): Promise<StoredRecord | null> =>
	// ast-grep-ignore: no-direct-pds-read
	client.getRecord({ collection: COLLECTION.theme, rkey });

/** The owner's themes, newest first, as record keys sort. */
const ownThemes = async (client: RepoClient): Promise<StoredRecord[]> =>
	// ast-grep-ignore: no-direct-pds-read
	(await client.listRecords(COLLECTION.theme)).toSorted((a, b) => (rkeyOf(a.uri) < rkeyOf(b.uri) ? 1 : -1));
