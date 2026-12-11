import { DEMO_DJ_PROFILES } from '../../../scripts/seed-data.ts';
import type { PerformerResult } from '#lib/types.ts';

/** The seed data's DJ `index` as Find DJs lists them, by their handle. */
export const listedDemoDj = (index: number): PerformerResult & { kind: 'dj' } => {
	const { handle, profile } = DEMO_DJ_PROFILES[index];
	const did = `did:plc:${handle.split('.')[0]}`;

	return {
		kind: 'dj',
		dj: {
			profile: {
				did,
				uri: `at://${did}/computer.localnetwork.profile/self`,
				cid: 'bafyprofile',
				record: { ...profile, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' },
				avatarUrl: null
			},
			handle,
			genres: profile.performer?.genres ?? []
		}
	};
};

/** Every DJ the seed data lists, as Find DJs would list them. */
export const listedDemoPerformers = (): PerformerResult[] => DEMO_DJ_PROFILES.map((_, index) => listedDemoDj(index));
