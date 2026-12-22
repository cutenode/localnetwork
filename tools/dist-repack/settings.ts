// The Azure Artifact Signing settings dist-workspace.toml names under [dist.azure-windows-sign],
// which locallibrary-release.yml's plan job hands to the signing jobs: they sign with no checkout of
// the repository (LOC-1323).
const names = ['endpoint', 'account-name', 'certificate-profile-name'];

/** The settings in the [dist.azure-windows-sign] table of `toml`, a dist-workspace.toml, by name. */
export function signingSettings(toml: string): Record<string, string> {
	// The table runs from its header to the next one, as .github/actions/unsigned-windows reads it.
	const table = /^\[dist\.azure-windows-sign\]$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(toml)?.[1];

	if (table === undefined) throw new Error('dist-workspace.toml has no [dist.azure-windows-sign] table');

	return Object.fromEntries(
		names.map((name) => {
			const value = new RegExp(`^${name} = "([^"]+)"`, 'm').exec(table)?.[1];

			if (!value) throw new Error(`[dist.azure-windows-sign] in dist-workspace.toml has no ${name}`);

			return [name, value];
		})
	);
}
