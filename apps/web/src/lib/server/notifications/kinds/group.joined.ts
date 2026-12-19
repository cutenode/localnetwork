import { z } from 'zod';
import { SPACE_KINDS, type SpaceKind } from '#lib/capabilities.ts';
import { kind } from '../kind';

const NOUN = { performer: 'an act', party: 'a party', venue: 'a venue' } satisfies Record<SpaceKind, string>;

const joined = z.object({ group: z.string(), kind: z.enum(SPACE_KINDS), handle: z.string().nullable() });

const named = (data: z.output<typeof joined>) => (data.handle ? `@${data.handle}` : NOUN[data.kind]);

/**
 * Someone became a member of a group, in Local Network or another app. Only the inbox shows it. It names the group by
 * its handle, and keeps nothing from the membership, which stays in the group's space.
 */
export default kind({
	topic: null,
	data: joined,
	render: (data) => ({ title: `You joined ${named(data)}` }),
	line: (data) => ({ subject: named(data), scope: named(data), who: '', did: () => 'you joined' })
});
