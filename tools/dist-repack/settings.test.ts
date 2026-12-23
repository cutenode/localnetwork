import { describe, expect, it } from 'vitest';
import { signingSettings } from './settings.ts';

const table = `[dist.azure-windows-sign]
endpoint = "https://eus.codesigning.azure.net/"
account-name = "localnetwork"
certificate-profile-name = "locallibrary"
`;

const settings = {
	endpoint: 'https://eus.codesigning.azure.net/',
	'account-name': 'localnetwork',
	'certificate-profile-name': 'locallibrary'
};

describe('signingSettings', () => {
	it('reads the table between the others', () => {
		expect(
			signingSettings(`[dist]\naccount-name = "other"\n\n${table}\n[dist.github-custom-runners]\nendpoint = "x"\n`)
		).toEqual(settings);
	});

	it('reads the table at the end of the file', () => {
		expect(signingSettings(`# Signing\n${table}`)).toEqual(settings);
	});

	it('fails without the table', () => {
		expect(() => signingSettings('[dist]\nendpoint = "x"\n')).toThrow(
			'dist-workspace.toml has no [dist.azure-windows-sign] table'
		);
	});

	it('fails on a table without a setting', () => {
		expect(() => signingSettings(table.replace(/^account-name.*\n/m, ''))).toThrow(
			'[dist.azure-windows-sign] in dist-workspace.toml has no account-name'
		);
	});

	// Another table's setting of the same name doesn't count.
	it('fails on a setting only another table has', () => {
		expect(() => signingSettings(`${table.replace(/^endpoint.*\n/m, '')}[dist.other]\nendpoint = "x"\n`)).toThrow(
			'[dist.azure-windows-sign] in dist-workspace.toml has no endpoint'
		);
	});
});
