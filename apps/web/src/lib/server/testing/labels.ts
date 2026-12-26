import { BSKY_LABELER_DID, type ComAtprotoLabelDefs } from '@atproto/api';

/** When the fixture takedowns are applied. */
export const TAKEDOWN_AT = '2026-12-03T10:00:00.000Z';

/** Bluesky's moderation service's !takedown label on `uri` (an account's DID or a record's at:// URI). */
export const takedownLabel = (
	uri: string,
	label: Partial<ComAtprotoLabelDefs.Label> = {}
): ComAtprotoLabelDefs.Label => ({ src: BSKY_LABELER_DID, uri, val: '!takedown', cts: TAKEDOWN_AT, ...label });

/** The negation that lifts `takedownLabel(uri)` a day after it was applied. */
export const liftedLabel = (uri: string) => takedownLabel(uri, { neg: true, cts: '2026-12-04T10:00:00.000Z' });

/** What staff are told about a page `takedownLabel` hid. */
export const TAKEDOWN_REASON = "Hidden by a !takedown label from Bluesky's moderation service, applied 2026-12-03.";
