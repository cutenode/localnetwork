import { describe, expect, it } from 'vitest';
import type { ProfileView } from '#lib/types.ts';
import { djShown } from './shown-performer';

describe('djShown', () => {
	const profile: ProfileView = {
		did: 'did:plc:neon',
		uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
		cid: 'bafyprofile',
		record: { basics: { name: 'Neon' }, createdAt: '', updatedAt: '' },
		avatarUrl: null
	};

	it('reads a profile with no performer section as a DJ with an empty one', () => {
		expect(djShown(profile)).toEqual({
			ref: { kind: 'dj', did: 'did:plc:neon' },
			uri: profile.uri,
			cid: 'bafyprofile',
			repo: 'did:plc:neon',
			name: 'Neon',
			kind: 'DJ',
			basics: { name: 'Neon' },
			performer: {},
			avatarUrl: null
		});
	});

	it('keeps the performer section a profile has', () => {
		const performer = { tagline: 'Rolling techno' };
		expect(djShown({ ...profile, record: { ...profile.record, performer } }).performer).toEqual(performer);
	});
});
