import type { ProfileLink } from '#lib/types.ts';

/**
 * A DJ a lineup names who has no profile on Local Network yet, as the lineup picker offers them: their name, the links
 * the host who added them gave (which tell two of the same name apart), and what the lineup row holds: their page, or
 * once they've claimed it, their profile's `@handle`.
 */
export type UnclaimedDjOption = { uri: string; rkey: string; name: string; links: ProfileLink[]; path: string };

/** The body `/api/unclaimed-djs` answers a search with. */
export type UnclaimedDjsResponse = { djs: UnclaimedDjOption[] };

/** The body `/api/unclaimed-djs` answers an add with: the DJ added, or the one a link showed was already there. */
export type AddUnclaimedDjResponse = { dj: UnclaimedDjOption; reused: boolean } | { error: string };

/** Whether a lineup row's value is an unclaimed DJ's page, which the row shows by name instead of as a field. */
export const isUnclaimedDjPath = (value: string) => /^\/dj\/[a-z2-7]{13}(\/|$)/.test(value);

/** The most links an unclaimed DJ keeps, as its lexicon allows. */
export const MAX_DJ_LINKS = 12;
