import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import vectors from '../../../../../../flags/vectors.json' with { type: 'json' };
import { bucket, isOn } from './evaluate';

const did = fc.stringMatching(/^did:plc:[a-z2-7]{24}$/);

const key = fc.stringMatching(/^[a-z][a-zA-Z0-9]{0,20}$/);

const percentage = fc.integer({ min: 0, max: 100 });

describe('the rule locallibrary shares', () => {
	it.each(vectors.cases)('$key for $did at $percentage%', (vector) => {
		// A case without `enabled` is a flag whose record doesn't say, which is on.
		// One without `signedOut` is a flag signed-out visitors don't have.
		const {
			key: flag,
			did: viewer,
			enabled = true,
			signedOut = false,
			everyone,
			targeted,
			percentage: share,
			bucket: expected,
			on
		} = vector;

		expect(viewer === null ? null : bucket(flag, viewer)).toBe(expected);
		expect(isOn({ enabled, signedOut, everyone, targeted, percentage: share }, flag, viewer)).toBe(on);
	});
});

describe('turning a flag off', () => {
	it('is off for everyone, whatever its gates say', async () => {
		await fc.assert(
			fc.property(
				key,
				fc.option(did),
				fc.boolean(),
				fc.boolean(),
				fc.boolean(),
				percentage,
				(flag, account, signedOut, everyone, targeted, share) => {
					expect(isOn({ enabled: false, signedOut, everyone, targeted, percentage: share }, flag, account)).toBe(false);
				}
			)
		);
	});
});

describe('rollouts', () => {
	it('keeps every account in as the percentage grows', async () => {
		await fc.assert(
			fc.property(key, did, percentage, percentage, (flag, account, a, b) => {
				const [low, high] = a < b ? [a, b] : [b, a];
				const gates = { enabled: true, signedOut: false, everyone: false, targeted: false };

				const stays =
					!isOn({ ...gates, percentage: low }, flag, account) || isOn({ ...gates, percentage: high }, flag, account);

				expect(stays).toBe(true);
			})
		);
	});

	it('takes in every account at 100 and none at 0', async () => {
		await fc.assert(
			fc.property(key, did, (flag, account) => {
				const gates = { enabled: true, signedOut: false, everyone: false, targeted: false };

				expect(isOn({ ...gates, percentage: 100 }, flag, account)).toBe(true);
				expect(isOn({ ...gates, percentage: 0 }, flag, account)).toBe(false);
			})
		);
	});

	it('never counts a signed-out visitor', async () => {
		await fc.assert(
			fc.property(key, percentage, (flag, share) => {
				const gates = { enabled: true, signedOut: false, everyone: false, targeted: false, percentage: share };

				expect(isOn(gates, flag, null)).toBe(false);
			})
		);
	});

	it('moves an account to a different bucket for a different flag', () => {
		const account = 'did:plc:z72i7hdynmk6r22z27h6tvur';

		expect(new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((flag) => bucket(flag, account))).size).toBeGreaterThan(1);
	});
});

describe('signed-out visitors', () => {
	it('get nothing until they are turned on, even a flag on for everyone', async () => {
		await fc.assert(
			fc.property(key, fc.boolean(), fc.boolean(), percentage, (flag, everyone, targeted, share) => {
				const gates = { enabled: true, signedOut: false, everyone, targeted, percentage: share };

				expect(isOn(gates, flag, null)).toBe(false);
			})
		);
	});

	it('get a flag once they are turned on and every account has it', () => {
		const gates = { enabled: true, signedOut: true, targeted: false };

		expect(isOn({ ...gates, everyone: true, percentage: 0 }, 'socialHome', null)).toBe(true);
		expect(isOn({ ...gates, everyone: false, percentage: 100 }, 'socialHome', null)).toBe(true);
		expect(isOn({ ...gates, everyone: false, percentage: 99 }, 'socialHome', null)).toBe(false);
	});

	it('only get what every account has, and change nothing for an account', async () => {
		await fc.assert(
			fc.property(key, did, fc.boolean(), percentage, (flag, account, everyone, share) => {
				const gates = { enabled: true, signedOut: true, everyone, targeted: false, percentage: share };

				expect(!isOn(gates, flag, null) || everyone || share === 100).toBe(true);
				expect(isOn(gates, flag, account)).toBe(isOn({ ...gates, signedOut: false }, flag, account));
			})
		);
	});
});
