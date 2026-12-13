# Installing locallibrary

## Install

There hasn't been a release yet (see [Releasing](../CONTRIBUTING.md#releasing)), so for now you
build it from source, with Rust 1.91 or newer:

```bash
git clone https://github.com/cutenode/localnetwork.git
cargo install --path localnetwork/apps/locallibrary --locked
```

This installs `locallibrary`. On Linux, the player's audio output needs the ALSA headers
(`sudo apt install libasound2-dev pkg-config` on Debian/Ubuntu).

Cargo features choose what's built. All four are on unless `--no-default-features` turns them
off:

- `account`: the Atmosphere account and publishing to it (`account`, `profile publish`, `sets
  publish`, `settings publish`, `settings import --from-handle` and `--from-account`, posting
  with `bug`, the player's sign-in, and the sidecar's `account.*`, `*.publish.*` and
  `*.unpublish.*` methods). The AT Protocol sign-in and identity clients and their DNS lookups are
  for this alone, about 40 of the 600 crates the command builds; the HTTP client, async runtime,
  TLS and keychain are built either way, for plugins. Without it the profile and its document are
  still made, just not published, and `bug` opens GitHub's bug report form.
- `tui`: the player (`locallibrary tui`, and `locallibrary` on its own in a terminal).
- `playback`: the player's audio output, and with it ALSA on Linux. Without it the player
  browses, edits and shows waveforms, but has no output to play through.
- `peers`: `store serve` and `store fetch`, copying snapshots between computers over the network
  ([iroh](https://iroh.computer)'s QUIC connections, about 100 more crates).

```bash
# A headless sidecar for a desktop app: no player, no account (about 440 crates)
cargo install --path localnetwork/apps/locallibrary --locked --no-default-features
# The same, with the account
cargo install --path localnetwork/apps/locallibrary --locked --no-default-features --features account
# The player without audio output: no ALSA headers needed on Linux
cargo install --path localnetwork/apps/locallibrary --locked --no-default-features --features tui,account
```

The library (`crates/locallibrary` at the repository root) has the `account` and `peers` features too, on by default.

### Once there's a release

Each [GitHub Release](https://github.com/cutenode/localnetwork/releases) will have `locallibrary` for
macOS (Apple silicon and Intel), Linux (x86_64) and Windows (x86_64), and installers for it. The
Linux and Windows builds are experimental and untested on hardware (see [Platforms](#platforms)).

```bash
# macOS and Linux
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/cutenode/localnetwork/releases/latest/download/locallibrary-installer.sh | sh

# Homebrew
brew install cutenode/tap/locallibrary
```

```powershell
# Windows
powershell -ExecutionPolicy Bypass -c "irm https://github.com/cutenode/localnetwork/releases/latest/download/locallibrary-installer.ps1 | iex"
```

The shell and PowerShell installers put `locallibrary` in `~/.cargo/bin` (`%USERPROFILE%\.cargo\bin`
on Windows). The Linux build needs glibc 2.35 or newer (Ubuntu 22.04, Debian 12) and ALSA's library
(`libasound2`, which desktops already have) for the player's audio.

### Shell completion and man pages

Tab completes commands and flags, and also the drives mounted now, their playlist paths, My Tags and
history lists, the libraries, sets and histories in the store (a library's name wherever one is
taken), player models and the steps `refresh --skip` leaves out: the shell asks `locallibrary`
itself as you type. Load the script from your
shell's startup file (rather than saving it once), so it always matches the `locallibrary` you have:

```bash
echo 'source <(locallibrary completions bash)' >> ~/.bashrc
echo 'source <(locallibrary completions zsh)' >> ~/.zshrc
locallibrary completions fish > ~/.config/fish/completions/locallibrary.fish
echo 'eval (locallibrary completions elvish | slurp)' >> ~/.elvish/rc.elv
```

In PowerShell, add `locallibrary completions powershell | Out-String | Invoke-Expression` to
`$PROFILE`. Where running `locallibrary` on Tab isn't wanted, `completions SHELL --static`
prints a script that completes only commands and flags. `locallibrary man -o DIR` writes a man
page for every command (`locallibrary.1`, `locallibrary-drive-ls.1`...) into `DIR`, for a
`man` path such as `/usr/local/share/man/man1`; `locallibrary man` prints the top-level one.

### Updating

locallibrary doesn't update itself yet. To get the latest version, run the installer command you
installed it with again, which replaces the binary in the same folder. With Homebrew, run
`brew upgrade locallibrary`. If you built it from source, pull the latest code
(`git -C localnetwork pull`) and run the same `cargo install` command again.

### Uninstalling

| Installed with                 | Uninstall                                                     |
| ------------------------------ | ------------------------------------------------------------- |
| The macOS and Linux installer  | `rm "$(command -v locallibrary)"`                             |
| The Windows installer          | `Remove-Item (Get-Command locallibrary).Source` in PowerShell |
| Homebrew                       | `brew uninstall locallibrary`                                 |
| `cargo install`, from source   | `cargo uninstall locallibrary`                                |

The installers also add their folder to your `PATH`: the macOS and Linux one with a line in your
shell's startup files (such as `.profile`, `.bashrc` and `.zshrc`, and
`~/.config/fish/conf.d/locallibrary.env.fish` for fish), and the Windows one in your user `Path` environment variable. Other tools installed the
same way can share that folder, so leave it on your `PATH` unless nothing else is in it. If you
added tab completion, remove its line from your shell's startup file too.

### Checking a download

If you download an archive from a [GitHub Release](https://github.com/cutenode/localnetwork/releases)
by hand, check it against the release's checksums before you unpack it. Each archive has a
`.sha256` file next to it, and `sha256.sum` lists them all. Download the archive and its `.sha256`
file into the same folder, then run, for the archive you downloaded:

```bash
# macOS
shasum -a 256 -c locallibrary-aarch64-apple-darwin.tar.xz.sha256
# Linux
sha256sum -c locallibrary-x86_64-unknown-linux-gnu.tar.xz.sha256
```

```powershell
# Windows: prints True when they match
(Get-FileHash locallibrary-x86_64-pc-windows-msvc.zip).Hash -eq (Get-Content locallibrary-x86_64-pc-windows-msvc.zip.sha256).Split(' ')[0]
```

macOS and Linux print `OK` after the file name when it matches. If it doesn't, download it again,
and don't run what's inside.

## Platforms

locallibrary is developed and used on macOS. **Linux and Windows are experimental, untested on
hardware**. CI runs the tests on both, and clippy for Windows, on every pull request that changes
locallibrary. Most commands only read and write files, and are
written to work the same on all three. The commands that drive the operating system's own disk tools
have only been tried on a real drive on macOS: `drive format` (with `--check-capacity` too, and `provision --format`),
`drive fsck`, `eject` (and `--eject` on `sync`, `library push` and `provision`, and `prep`) and
`drive rename --label`. On Linux and Windows the weekly disk-image tests format and eject a disk
image (`.github/workflows/locallibrary-scheduled.yml`), and nothing runs `drive fsck` or
`drive rename --label` there, so their plans carry a warning (the sidecar and the terminal
player show it too; `drive fsck`'s report has it), and you should check the result yourself
(`locallibrary drive disks`, `locallibrary drive ls`) before trusting a drive to it. Local
Network can pause formatting, `drive fsck --repair` and `drive rename --label` there with the
`pauseExperimentalDiskCommands` [feature flag](account.md#feature-flags): while it's on, they
say they're paused instead of touching the disk, formatting and relabelling before showing a plan.
