import { describe, expect, it } from 'internal.test';
import { keepCalendarEvent } from './calendar-event';
import type { ManagedProject } from './root-reads';

const ROOT = 'did:plc:root';

const PROJECT = {
	uri: `at://${ROOT}/computer.localnetwork.project/3kproject`,
	managers: ['did:plc:other', 'did:plc:dj']
};

describe('keepCalendarEvent', () => {
	it("should keep calendar events as written by an account that manages one of the root's projects", async () => {
		// Act
		const outcome = await keepCalendarEvent({ did: 'did:plc:dj' }, ROOT, managing([PROJECT]));

		// Assert
		expect(outcome).toBe(true);
	});

	it("should keep the root's own calendar events, though it manages no project", async () => {
		// Act
		const outcome = await keepCalendarEvent({ did: ROOT }, ROOT, managing([PROJECT]));

		// Assert
		expect(outcome).toBe(true);
	});

	it("should skip calendar events by an account that manages none of the root's projects", async () => {
		// Act
		const outcome = await keepCalendarEvent({ did: 'did:plc:nobody' }, ROOT, managing([PROJECT]));

		// Assert
		expect(outcome).toBeNull();
	});
});

// Helpers

/** Reads that find `projects` as the root's, each managed by the accounts it lists. */
const managing = (projects: ManagedProject[]) => ({
	managesProject: async (did: string) => projects.some((project) => project.managers.includes(did))
});
