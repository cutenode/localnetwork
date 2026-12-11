import { describe, expect, it } from 'vitest';
import { COLLECTION } from '../src/lib/nsid.ts';
import { validateRecord } from '../src/lib/server/atproto/lexicons.ts';
import { DEMO_CLAIMS, DEMO_DJ_PROFILES, DEMO_DJS, DEMO_MANAGERS, DEMO_PROJECTS, managersOf } from './seed-data.ts';

describe("the demo projects' managers", () => {
	it('give every demo project a manager', () => {
		const unmanaged = DEMO_PROJECTS.filter((_, index) => !managersOf(index).length).map(({ name }) => name);

		expect(unmanaged).toEqual([]);
	});

	it('come from accounts the seed makes, once per project, on projects that exist', () => {
		const accounts = new Set([
			'neon.test',
			...DEMO_DJS.map(({ handle }) => handle),
			...DEMO_MANAGERS.map(({ handle }) => handle)
		]);

		const pairs = DEMO_CLAIMS.map(({ handle, project }) => `${handle} ${project}`);

		expect(DEMO_CLAIMS.filter(({ handle }) => !accounts.has(handle))).toEqual([]);
		expect(DEMO_CLAIMS.filter(({ project }) => !DEMO_PROJECTS[project])).toEqual([]);
		expect(new Set(pairs).size).toBe(pairs.length);
	});

	it('leave nobody the seed makes to manage without managing anything', () => {
		const idle = DEMO_MANAGERS.filter(({ handle }) => !DEMO_CLAIMS.some((claim) => claim.handle === handle));

		expect(idle).toEqual([]);
	});

	it("list a project's managers in the order they joined, so the first is its creator", () => {
		expect(managersOf(0)).toEqual(['neon.test']);
		expect(managersOf(1)).toEqual(['neon.test']);
		expect(managersOf(8)).toEqual(['harbour.test']);
	});
});

describe('the demo DJ profiles', () => {
	it('are profiles the lexicons take, with no fee amounts in public', () => {
		const at = '2026-11-01T00:00:00.000Z';

		for (const { profile } of DEMO_DJ_PROFILES) {
			expect(() => validateRecord(COLLECTION.profile, { ...profile, createdAt: at, updatedAt: at })).not.toThrow();
			expect(JSON.stringify(profile.performer)).not.toMatch(/currency|Amount/);
		}
	});

	it('come from accounts the seed makes, one each', () => {
		const accounts = new Set([...DEMO_DJS.map(({ handle }) => handle), ...DEMO_MANAGERS.map(({ handle }) => handle)]);
		const handles = DEMO_DJ_PROFILES.map(({ handle }) => handle);

		expect(handles.filter((handle) => !accounts.has(handle))).toEqual([]);
		expect(new Set(handles).size).toBe(handles.length);
	});
});
