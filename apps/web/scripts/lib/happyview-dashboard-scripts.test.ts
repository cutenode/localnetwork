import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { dashboardScripts } from './happyview-dashboard-scripts.ts';

describe('dashboardScripts', () => {
	it("should give each other app's collection the deploy tracks a record script", async () => {
		// Act
		const scripts = await dashboardScripts();

		// Assert
		expect(scripts.map((script) => script.id)).toEqual([
			'record.index:app.bsky.actor.profile',
			'record.index:app.bsky.graph.follow',
			'record.index:app.bsky.graph.verification',
			'record.index:app.userinput.space',
			'record.index:community.lexicon.calendar.event',
			'record.index:community.lexicon.calendar.rsvp',
			'record.index:dev.keytrace.claim'
		]);
	});

	it("should import nothing but HappyView's own modules, which a dashboard script can", async () => {
		// Act
		const scripts = await dashboardScripts();

		// Assert
		const imports = scripts.flatMap(({ id, body }) =>
			ts.preProcessFile(body, true, true).importedFiles.map(({ fileName }) => `${id} ${fileName}`)
		);

		expect(imports.filter((line) => !/ (internal|happyview)\.\w+$/.test(line))).toEqual([]);
		expect(imports).toContain('record.index:app.bsky.graph.follow happyview.sql');
	});

	it('should export each script as the module default, where HappyView looks for handle', async () => {
		// Act
		const scripts = await dashboardScripts();

		// Assert
		expect(scripts.filter(({ body }) => !/^export \{\s*handle as default\s*\};$/m.test(body))).toEqual([]);
	});
});
