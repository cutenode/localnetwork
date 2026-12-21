// From the repository root: `node tools/clips/cli.ts` makes every tool clip again and writes their stamps (clips.ts).
// It needs agg (`brew install agg`, or `cargo install --locked agg`) and ffmpeg.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { aggArgs, CLIPS, CLIPS_DIR, castOf, ffmpegArgs, STAMPS, stampOf } from './clips.ts';

const scratch = mkdtempSync(join(tmpdir(), 'tool-clips-'));

const stamps: Record<string, string> = {};

mkdirSync(CLIPS_DIR, { recursive: true });

try {
	for (const [name, path] of Object.entries(CLIPS)) {
		const text = readFileSync(path, 'utf8');
		const cast = castOf(text);
		const gif = join(scratch, `${name}.gif`);

		execFileSync('agg', aggArgs(cast, path, gif), { stdio: 'inherit' });
		execFileSync('ffmpeg', ffmpegArgs(cast, gif, join(CLIPS_DIR, `${name}.mp4`)), { stdio: 'inherit' });
		stamps[name] = stampOf(text);
	}
} finally {
	rmSync(scratch, { recursive: true, force: true });
}

writeFileSync(STAMPS, `${JSON.stringify(stamps, null, '\t')}\n`);
