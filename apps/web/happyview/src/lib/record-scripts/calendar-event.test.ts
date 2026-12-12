import { describe, expect, it } from 'internal.test';
import { keepCalendarEvent } from './calendar-event';

const ROOT = 'did:plc:root';

/** Reads that find a Local Network profile for the accounts `withProfiles` lists. */
const profiles = (withProfiles: string[]) => ({ hasProfile: async (did: string) => withProfiles.includes(did) });

describe('keepCalendarEvent', () => {
	it('should keep calendar events as written by an account with a Local Network profile', async () => {
		// Act
		const outcome = await keepCalendarEvent({ did: 'did:plc:dj' }, ROOT, profiles(['did:plc:dj']));

		// Assert
		expect(outcome).toBe(true);
	});

	it("should keep the root's own calendar events, though it has no profile", async () => {
		// Act
		const outcome = await keepCalendarEvent({ did: ROOT }, ROOT, profiles([]));

		// Assert
		expect(outcome).toBe(true);
	});

	it('should skip calendar events by an account without a profile', async () => {
		// Act
		const outcome = await keepCalendarEvent({ did: 'did:plc:nobody' }, ROOT, profiles(['did:plc:dj']));

		// Assert
		expect(outcome).toBeNull();
	});
});
