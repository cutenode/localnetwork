import check from './captures/locallibrary/check.png?enhanced&w=2560;1600;960';
import checkPhone from './captures/locallibrary/check-phone.png?enhanced';
import drives from './captures/locallibrary/drives.png?enhanced&w=2560;1600;960';
import drivesPhone from './captures/locallibrary/drives-phone.png?enhanced';
import library from './captures/locallibrary/library.png?enhanced&w=2560;1600;960';
import libraryPhone from './captures/locallibrary/library-phone.png?enhanced';
import mixes from './captures/locallibrary/mixes.png?enhanced&w=2560;1600;960';
import mixesPhone from './captures/locallibrary/mixes-phone.png?enhanced';
import player from './captures/locallibrary/player.png?enhanced&w=2560;1600;960';
import playerPhone from './captures/locallibrary/player-phone.png?enhanced';
import report from './captures/locallibrary/report.png?enhanced&w=2560;1600;960';
import reportPhone from './captures/locallibrary/report-phone.png?enhanced';
import snapshots from './captures/locallibrary/snapshots.png?enhanced&w=2560;1600;960';
import snapshotsPhone from './captures/locallibrary/snapshots-phone.png?enhanced';
import clip from './clips/locallibrary.mp4?url';
import { changelogEntry, docSection, loadDocs } from './docs.ts';
// Written by locallibrary, which signs in as https://<host>/oauth-client-metadata.json:
//   locallibrary account client-metadata -o apps/web/src/lib/tools/locallibrary/oauth-client-metadata.json
import clientMetadata from './locallibrary/oauth-client-metadata.json?raw';
// Written by apps/web/scripts/locallibrary-version.ts as part of cutting a release.
import shown from './locallibrary/version.json' with { type: 'json' };
import type { Tool } from './types.ts';

const { version } = shown;

// The latest release, which a prerelease never is.
const latest = 'https://github.com/cutenode/localnetwork/releases/latest';

// Its installers.
const releases = `${latest}/download`;

const docs = loadDocs(
	'apps/locallibrary',
	import.meta.glob<string>('../../../../locallibrary/{README.md,CHANGELOG.md,docs/*.md}', {
		query: '?raw',
		import: 'default',
		eager: true
	})
);

// The install guide, with its Platforms section and how to update and uninstall.
const guide = '/tools/locallibrary/docs/install';

// The README's safety list, which the page shows as it stands, so there's one copy to keep right. loadDocs puts the
// README first.
const SAFETY = 'Is it safe?';

const [readme] = docs;

export const locallibrary: Tool = {
	id: 'locallibrary',
	name: 'locallibrary',
	kind: 'Terminal app for macOS, experimental on Linux and Windows',
	tagline: 'Keeps your rekordbox USB drives in sync, backed up and edited.',
	pitch: 'A terminal app that keeps your rekordbox USB drives in sync, backed up and edited.',
	summary:
		'A command line tool and terminal player for DJs who export from rekordbox to a USB drive and play it on CDJs or XDJs. Every change shows its plan and asks first, and undo takes the last one back.',
	// The player full screen, playing Knife Party's "Bonfire" into its bridge.
	clip,
	cues: [
		{
			name: 'Play',
			line: "Plays your drives with rekordbox's own waveforms, phrases and hot cues",
			capture: {
				picture: player,
				phone: playerPhone,
				alt: 'locallibrary playing a track in a terminal: its rekordbox waveform scrolling past the playhead, with BPM, key, the current phrase and the phrases ahead'
			}
		},
		{
			name: 'Sync',
			line: 'Keeps every copy of your library identical to the drive you export to, My Settings included',
			capture: {
				picture: drives,
				phone: drivesPhone,
				alt: "locallibrary's Drives view: the DEMO and DJ drives, and for DJ its tracks, free space, My Settings files and a vault that's up to date"
			}
		},
		{
			name: 'Edit',
			line: 'Edits playlists, tags, cues, ratings and cover art right on your drives',
			capture: {
				picture: library,
				phone: libraryPhone,
				alt: "locallibrary's Library view: two drives, their playlists, and twelve tracks with artist, BPM, key and length"
			}
		},
		{
			name: 'Check',
			line: "Checks drives before a set, down to the tracks a player won't load",
			capture: {
				picture: check,
				phone: checkPhone,
				alt: "locallibrary check on a drive for CDJ-3000 and CDJ-2000NXS2 players: a 176.4 kHz WAV neither player will load, and warnings that twelve tracks have no waveform, beat grid or cues and that the drive's file system wasn't checked"
			}
		},
		{
			name: 'History',
			line: 'Keeps a history of your library, so a lost drive can be rebuilt',
			capture: {
				picture: snapshots,
				phone: snapshotsPhone,
				alt: "locallibrary's Snapshots view: two snapshots of the DJ library, as exported and after a hi-res upgrade, and one of DEMO"
			}
		},
		{
			name: 'Tracklist',
			line: 'Turns the history players record into tracklists for Mixcloud, YouTube or a CUE sheet',
			capture: {
				picture: mixes,
				phone: mixesPhone,
				alt: "A recorded set in locallibrary's Mixes view: the set's waveform, four tracks identified along a timeline, and the key and tempo of each mix"
			}
		},
		{
			name: 'Report',
			line: 'Makes a report of a recorded set to share, with its waveform, tracks on a timeline and tempo',
			capture: {
				picture: report,
				phone: reportPhone,
				alt: "A recorded set's report in a browser: the mix's waveform with each track along a timeline, and a chart of its tempo"
			}
		}
	],
	install: {
		ready: {
			flag: 'locallibraryInstallers',
			release: { href: changelogEntry('locallibrary', docs, version), label: `Version ${version}` },
			status: 'Free, with installers for macOS, Linux and Windows.',
			note: 'Linux and Windows are experimental.',
			more: { href: `${guide}#platforms`, label: 'What that means' },
			steps: [
				{
					text: 'Run the command for your computer in a terminal.',
					// Where the installers put it is `install-path` in dist-workspace.toml.
					choices: [
						{
							label: 'macOS and Linux',
							for: ['macos', 'linux'],
							command: `curl --proto '=https' --tlsv1.2 -LsSf ${releases}/locallibrary-installer.sh | sh`,
							where: 'It goes in ~/.local/bin.'
						},
						{
							label: 'Homebrew',
							command: 'brew install cutenode/tap/locallibrary',
							where: "It goes in Homebrew's own folder."
						},
						{
							label: 'Windows',
							for: ['windows'],
							command: `powershell -ExecutionPolicy Bypass -c "irm ${releases}/locallibrary-installer.ps1 | iex"`,
							where: String.raw`It goes in %USERPROFILE%\.local\bin.`
						}
					],
					more: { href: `${guide}#updating`, label: 'Updating and uninstalling' },
					link: { href: latest, label: 'All downloads' }
				},
				{ text: 'Open a new terminal window, plug in your drives and set it up.', command: 'locallibrary setup' }
			]
		},
		source: {
			note: 'Building it from source with Rust takes a few minutes on a Mac:',
			steps: [
				{ text: "Install Apple's command line tools.", command: 'xcode-select --install' },
				{
					text: 'Install Rust and follow its prompts.',
					command: "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"
				},
				{
					text: 'Open a new Terminal window, then download and build it. The first build takes a few minutes.',
					command:
						'git clone https://github.com/cutenode/localnetwork.git\ncargo install --path localnetwork/apps/locallibrary --locked'
				},
				{ text: 'Plug in your drives and set it up.', command: 'locallibrary setup' }
			]
		}
	},
	status: 'Free. No download yet: you build it from source on a Mac.',
	sections: [
		{ title: SAFETY, markdown: docSection(readme.markdown, SAFETY, readme.path) },
		{
			title: 'Signing in',
			markdown: `locallibrary signs in with your Atmosphere account, the one you use for Bluesky and other AT Protocol apps. You sign in on your account's own server, in your browser, so locallibrary never sees your password.

Signing in asks who you are. Signing in from the player also asks to publish the keys you set in it, so they follow you to your other computers. Sign out with \`locallibrary account logout\`, or remove locallibrary in your account's settings, at any time. Servers read its details from [its client document](https://locallibrary.localnetwork.computer/oauth-client-metadata.json).`
		},
		{
			title: 'Publishing',
			markdown: `The first time you publish, locallibrary asks for one more permission: to create, replace and delete eight kinds of record in your account, and to upload a set's recording. It can also keep your [personal space](docs/account.md#personal-space), if you turn it on, and share sets with your managers before you publish them. It can't touch anything else.

- \`locallibrary sets publish\` writes a set: the day, venue, event and tracks in order. With \`--to atmosphere:recording\` it uploads the set's recording too.
- \`locallibrary sets delete\` takes a set and its recording off your account.
- \`locallibrary settings publish\` writes your My Settings.
- \`locallibrary profile publish\` writes a rounded summary of how you play.
- \`locallibrary playlist publish\` writes a playlist you share, or with \`--picks\` your Picks.

Each one shows what it will publish and asks first. Tracks you mark unnamed go out without a name, and a set's notes, file paths and recording (unless you upload it) stay on your computer. What's published is public, on [your Local Network profile](/@me). [Atmosphere account](docs/account.md#publishing) has the details.

A mix exported with \`locallibrary mix export … -o\` can go on your profile too, with its tracklist. [Preview its report](/mixes/preview) first.`
		}
	],
	docs,
	hosts: () => [(process.env.LOCALLIBRARY_HOST || 'locallibrary.localnetwork.computer').toLowerCase()],
	clientMetadata
};
