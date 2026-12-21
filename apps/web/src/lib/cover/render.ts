import colors from '../../../../../packages/tokens/colors.json' with { type: 'json' };

/**
 * Generated covers, the Style lab's five (`web-directions-9.html`), for events and sets without art of their own
 * (LOC-1260). A cover is drawn from a style, a seed and up to two rekordbox color names, and the same three always
 * draw the same pixels. A cover is content, like a flyer: it has its own dark ground and its own light ink, so it
 * draws the same in Dark, Light and Green.
 */
export const COVER_STYLES = ['glow', 'dither', 'text', 'waveform', 'spectrum'] as const;

export type CoverStyle = (typeof COVER_STYLES)[number];

export type TrackColor = keyof typeof colors.trackColors;

export type CoverSpec = { style: CoverStyle; seed: number; colors?: TrackColor[] };

/** Where the pointer is over a cover, 0 to 1 across and down, and `k`, how far the cover has eased toward it. */
export type Pointer = { x: number; y: number; k: number };

type Draw = (g: CanvasRenderingContext2D, w: number, h: number, look: Look) => void;

type Look = { seed: number; c1: string; c2: string; c3: string; ptr: Pointer | null };

/** rekordbox's eight track colors, in rekordbox's order. */
export const TRACK = Object.values(colors.trackColors);

// SAFETY: the keys of colors.trackColors are exactly TrackColor, which is defined as those keys.
const NAMES = Object.keys(colors.trackColors) as TrackColor[];

// The pairs a seed picks from when no colors are given: two of the eight that sit well together.
const PAIRS = [
	[0, 6],
	[7, 5],
	[2, 1],
	[6, 5],
	[0, 2],
	[7, 0],
	[5, 4],
	[3, 2],
	[1, 7],
	[6, 0]
] as const;

/** Each seed's ground: near black, tinted. */
const GROUND = ['#14061f', '#1a0608', '#170c02', '#05140a', '#03121a', '#060a24', '#10061e'];

/**
 * The light ink for the parts of a cover drawn in a text color (the waveform's core, the beat grid, quiet characters),
 * which text set on a cover uses too, since a cover is dark in every mode.
 */
export const INK = '#f5f7fb';

/** The mark over each bar's first beat on the waveform's grid, as locallibrary draws it. */
const DOWNBEAT = '#f0509a';

/** The Text style's face: the site's mono, read from the theme's `--font-mono` when it draws, so it can't drift from it. */
export const mono = () => getComputedStyle(document.documentElement).getPropertyValue('--font-mono');

/** A seeded generator: the same seed gives the same run of numbers, 0 to 1. */
export function rng(seed: number) {
	let s = (seed * 2654435761) % 4294967296;

	return () => (s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296;
}

/** A seed for a string, like a record key, so a cover with no seed of its own still picks the same one every time. */
export function seedFor(key: string) {
	let h = 2166136261;

	for (const char of key) h = Math.imul(h ^ char.charCodeAt(0), 16777619);

	return (h >>> 0) % 100000;
}

/** The cover a record gets when its owner hasn't picked one: Dither, seeded from its record key. */
export function defaultCover(rkey: string, trackColors?: TrackColor[]): CoverSpec {
	const cover: CoverSpec = { style: 'dither', seed: seedFor(rkey) };

	if (trackColors?.length) cover.colors = trackColors.slice(0, 2);

	return cover;
}

/** The cover's three colors: the two it was given, or a pair its seed picks, and a third a few steps around from the first. */
export function palette(seed: number, given: TrackColor[] = []): [string, string, string] {
	const pair = PAIRS[seed % PAIRS.length];
	const [first, second] = [given[0] ? NAMES.indexOf(given[0]) : pair[0], given[1] ? NAMES.indexOf(given[1]) : pair[1]];

	return [TRACK[first], TRACK[second], TRACK[(first + 3 + (seed % 3)) % TRACK.length]];
}

/** A point moved the way the pointer is, by `depth`, so layers shift by different amounts like a tilted print. */
const drift = (v: number, at: number | undefined, size: number, depth: number, ptr: Pointer | null) =>
	ptr && at !== undefined ? v + (at - 0.5) * size * depth * ptr.k : v;

/** A seeded loudness envelope in three bands (low, mid, high), the shape the waveform and spectrum draw. */
function bands(seed: number, n: number) {
	const r = rng(seed);
	let env = 0.6;
	const out: [number, number, number][] = [];

	for (let i = 0; i < n; i++) {
		const t = i / n;
		env = Math.min(1, Math.max(0.3, env + (r() - 0.5) * 0.22));
		const dip = t < 0.05 || t > 0.95 ? 0.35 : Math.abs(t - (0.35 + (seed % 5) * 0.06)) < 0.04 ? 0.25 : 1;
		const a = env * dip * (0.78 + r() * 0.22);
		out.push([a, a * (0.55 + r() * 0.3), a * (0.25 + r() * 0.3)]);
	}

	return out;
}

const canvas = (w: number, h: number) => {
	const c = document.createElement('canvas');
	c.width = Math.max(1, Math.round(w));
	c.height = Math.max(1, Math.round(h));

	return c;
};

const context = (c: HTMLCanvasElement) => {
	const g = c.getContext('2d', { willReadFrequently: true });

	if (!g) throw new Error('A cover needs a 2D canvas');

	return g;
};

/** Glow: two of the night's colors as soft light from opposite corners, a third faintly in another, and film grain. */
function glow(g: CanvasRenderingContext2D, w: number, h: number, { seed, c1, c2, c3, ptr }: Look, grain = true) {
	const r = rng(seed * 7 + 3);

	const corners = [
		[0, 0],
		[1, 0],
		[1, 1],
		[0, 1]
	] as const;

	const k = seed % 4;
	const big = Math.max(w, h);

	const lights = [
		[c1, corners[k], 1, 0.6, 0.55],
		[c2, corners[(k + 2) % 4], 0.95, 0.55, 0.34],
		[c3, corners[(k + 1) % 4], 0.4, 0.36, 0.7]
	] as const;

	g.globalCompositeOperation = 'screen';

	for (const [color, [cx, cy], strength, reach, depth] of lights) {
		const x = drift(cx * w + (r() - 0.5) * w * 0.2, ptr?.x, w, depth, ptr);
		const y = drift(cy * h + (r() - 0.5) * h * 0.2, ptr?.y, h, depth, ptr);
		const light = g.createRadialGradient(x, y, 0, x, y, big * reach);
		light.addColorStop(0, color);
		light.addColorStop(0.3, `${color}99`);
		light.addColorStop(1, `${color}00`);
		g.globalAlpha = strength;
		g.fillStyle = light;
		g.fillRect(0, 0, w, h);
	}

	g.globalAlpha = 1;
	g.globalCompositeOperation = 'source-over';

	if (!grain) return;

	const gr = rng(seed + 99);
	const dots = Math.round((w * h) / 9);

	for (let i = 0; i < dots; i++) {
		g.fillStyle = gr() > 0.5 ? '#ffffff' : '#000000';
		g.globalAlpha = 0.025 + gr() * 0.035;
		g.fillRect(Math.floor(gr() * w), Math.floor(gr() * h), 1, 1);
	}

	g.globalAlpha = 1;
}

/** An 8x8 ordered-dither threshold map, 0 to 1 a cell, row by row. */
export const BAYER8 = (() => {
	const m = [
		[0, 2],
		[3, 1]
	];

	let b = m;

	for (let n = 2; n < 8; n *= 2) {
		const next: number[][] = [];

		for (let y = 0; y < n * 2; y++) {
			next.push([]);

			for (let x = 0; x < n * 2; x++) next[y].push(4 * b[y % n][x % n] + m[(y / n) | 0][(x / n) | 0]);
		}

		b = next;
	}

	return b.flat().map((v) => (v + 0.5) / 64);
})();

/** Dither: the night's two colors fading in from opposite corners in a crisp ordered dither, like 1-bit art in color. */
function dither(g: CanvasRenderingContext2D, w: number, h: number, { seed, c1, c2, ptr }: Look) {
	const p = w < 120 ? 2 : 4;
	const cols = Math.ceil(w / p);
	const rows = Math.ceil(h / p);
	const r = rng(seed * 7 + 3);

	const corners = [
		[0, 0],
		[1, 0],
		[1, 1],
		[0, 1]
	] as const;

	const k = seed % 4;
	const [ax, ay] = corners[k];
	const [bx, by] = corners[(k + 2) % 4];
	const a = [ax + (r() - 0.5) * 0.2, ay + (r() - 0.5) * 0.2];
	const b = [bx + (r() - 0.5) * 0.2, by + (r() - 0.5) * 0.2];

	for (const [point, depth] of [
		[a, 0.3],
		[b, 0.16]
	] as const) {
		point[0] = drift(point[0], ptr?.x, 1, depth, ptr);
		point[1] = drift(point[1], ptr?.y, 1, depth, ptr);
	}

	const aspect = w / h;

	const fall = (x: number, y: number, [px, py]: number[]) =>
		Math.max(0, 1 - Math.hypot((x - px) * aspect, y - py) / (Math.max(aspect, 1) * 0.72));

	for (let y = 0; y < rows; y++) {
		for (let x = 0; x < cols; x++) {
			const u = x / cols;
			const v = y / rows;
			const t = BAYER8[(y % 8) * 8 + (x % 8)];
			const w1 = Math.pow(fall(u, v, a), 2.2) * 0.9;
			const w2 = Math.pow(fall(u, v, b), 2.2) * 0.8;
			const color = w1 >= w2 ? (w1 > t ? c1 : w2 > t ? c2 : null) : w2 > t ? c2 : w1 > t ? c1 : null;

			if (!color) continue;
			g.fillStyle = color;
			g.fillRect(x * p, y * p, p, p);
		}
	}
}

/** Text: the glow drawn in characters, brightest as the densest, each in its own color, like a terminal. */
function text(g: CanvasRenderingContext2D, w: number, h: number, look: Look) {
	const fs = w < 120 ? 7 : 12;
	const cw = fs * 0.7;
	const lh = fs * 1.3;
	const cols = Math.ceil(w / cw);
	const rows = Math.ceil(h / lh);
	const small = context(canvas(cols, rows));
	glow(small, cols, rows, look, false);
	const d = small.getImageData(0, 0, cols, rows).data;
	const ramp = '.,:;-=+*%#@';
	const r = rng(look.seed * 5 + 1);

	g.font = `500 ${fs}px ${mono()}`;
	g.textBaseline = 'top';

	for (let y = 0; y < rows; y++) {
		for (let x = 0; x < cols; x++) {
			const i = (y * cols + x) * 4;
			const l = ((0.3 * d[i] + 0.59 * d[i + 1] + 0.11 * d[i + 2]) / 255) * (d[i + 3] / 255);
			const quiet = r();
			const step = Math.floor(Math.pow(l, 0.75) * ramp.length * 1.2);

			// Where there's no light the grid carries on in faint punctuation, so the whole cover reads as a page of text.
			if (step < 1) {
				if (quiet > 0.45) {
					g.globalAlpha = 0.13;
					g.fillStyle = INK;
					g.fillText(quiet > 0.85 ? ':' : '.', x * cw, y * lh);
				}

				continue;
			}

			const lift = 255 / Math.max(1, d[i], d[i + 1], d[i + 2]);
			g.globalAlpha = Math.min(1, 0.45 + l * 1.6);
			g.fillStyle = `rgb(${(d[i] * lift) | 0},${(d[i + 1] * lift) | 0},${(d[i + 2] * lift) | 0})`;
			g.fillText(ramp[Math.min(ramp.length - 1, step)], x * cw, y * lh);
		}
	}

	g.globalAlpha = 1;
}

/** Waveform: locallibrary's 3-band waveform (low blue, mid orange, highs in ink) on a beat grid; the playhead follows the pointer. */
function waveform(g: CanvasRenderingContext2D, w: number, h: number, { seed, ptr }: Look) {
	const tiny = w < 120;
	const bl = tiny ? 3 : Math.max(6, Math.round(w / 90));
	const cols = Math.ceil(w / bl) + 2;
	const total = cols * 2;
	const b = bands(seed, Math.ceil(total / 2) + 1);
	const mid = Math.round((h * (tiny ? 0.5 : 0.46)) / bl) * bl;
	const start = (total - cols) * (0.25 + (seed % 5) * 0.1);
	const i0 = Math.floor(start);
	const fx = (start - i0) * bl;
	const height = (v: number) => Math.max(1, Math.round((v * h * 0.4) / bl)) * bl;

	if (!tiny) {
		for (let j = 0; j < cols; j++) {
			const i = i0 + j;
			const x = Math.round(j * bl - fx);

			if (i % 16 === 0) {
				g.fillStyle = DOWNBEAT;
				g.globalAlpha = 0.9;
				g.fillRect(x, 0, 2, 10);
				g.fillStyle = INK;
				g.globalAlpha = 0.28;

				for (let y = 14; y < h; y += 8) g.fillRect(x, y, 1, 4);
			} else if (i % 4 === 0) {
				g.fillStyle = INK;
				g.globalAlpha = 0.4;
				g.fillRect(x, 0, 1, 8);
			}
		}
	}

	g.globalAlpha = 1;

	for (let j = 0; j < cols; j++) {
		const v = b[(i0 + j) >> 1];
		const x = Math.round(j * bl - fx);

		for (const [color, a] of [
			[colors.bands.low, v[0]],
			[colors.bands.mid, v[1]],
			[INK, v[2] * 0.8]
		] as const) {
			const bh = height(a);
			g.fillStyle = color;
			g.fillRect(x, mid - bh, bl + 1, bh * 2);
		}
	}

	const head = Math.round(w * (0.5 + (ptr ? (ptr.x - 0.5) * ptr.k : 0)));
	g.fillStyle = INK;
	g.fillRect(head - 1, 0, 2, h);

	if (tiny) return;
	g.beginPath();
	g.moveTo(head - 7, 0);
	g.lineTo(head + 7, 0);
	g.lineTo(head, 10);
	g.closePath();
	g.fill();
}

/** Spectrum: an analyzer's bars running through the night's colors as they rise, each with a peak; bars lift under the pointer. */
function spectrum(g: CanvasRenderingContext2D, w: number, h: number, { seed, c1, c2, c3, ptr }: Look) {
	const tiny = w < 120;
	const nb = tiny ? 7 : Math.max(12, Math.round(w / 26));
	const pitch = w / nb;
	const bw = Math.max(2, Math.round(pitch * 0.5));
	const b = bands(seed, nb);
	const base = h * (tiny ? 0.94 : 0.9);
	const span = base - h * 0.12;
	const r = rng(seed * 13 + 5);
	const fill = g.createLinearGradient(0, base, 0, h * 0.12);
	fill.addColorStop(0, c1);
	fill.addColorStop(0.55, c2);
	fill.addColorStop(0.95, c3);
	fill.addColorStop(1, c3);
	g.fillStyle = fill;

	for (let i = 0; i < nb; i++) {
		const t = (i + 0.5) / nb;
		const hump = 0.3 + 0.7 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.15)), 0.8);
		const still = Math.min(1, b[i][0] * hump * 0.95);
		const float = 0.05 + r() * 0.14;
		const lift = ptr ? Math.exp(-Math.pow((t - ptr.x) / 0.17, 2)) * ptr.k * (0.2 + 0.5 * (1 - ptr.y)) : 0;
		const level = Math.min(1, still + lift);
		const peak = Math.min(1.06, Math.max(still + float, level + 0.04));
		const x = Math.round(i * pitch + (pitch - bw) / 2);
		const bh = Math.round(level * span);
		g.fillRect(x, base - bh, bw, bh);
		g.fillRect(x, Math.round(base - peak * span), bw, tiny ? 1 : 3);
	}
}

const DRAW: Record<CoverStyle, Draw> = {
	glow: (g, w, h, look) => glow(g, w, h, look),
	dither,
	text,
	waveform,
	spectrum
};

/**
 * Draws `spec` into `g` across `w` by `h` (in the context's own units), on its ground, leaning toward `ptr` if given.
 * `own` is a ground and three colors to draw in instead of the spec's, as a card's owner picked them (og/pixels.ts).
 */
export function drawCover(
	g: CanvasRenderingContext2D,
	w: number,
	h: number,
	spec: CoverSpec,
	ptr: Pointer | null = null,
	own: { ground: string; colors: [string, string, string] } | null = null
) {
	const [c1, c2, c3] = own?.colors ?? palette(spec.seed, spec.colors);
	g.globalAlpha = 1;
	g.globalCompositeOperation = 'source-over';
	g.fillStyle = own?.ground ?? groundOf(spec);
	g.fillRect(0, 0, w, h);
	g.imageSmoothingEnabled = false;
	DRAW[spec.style](g, w, h, { seed: spec.seed, c1, c2, c3, ptr });
}

/** The ground a cover is drawn on, which anything set on it fades into. */
export const groundOf = (spec: CoverSpec) => GROUND[spec.seed % GROUND.length];

/** The two shapes a cover is saved in: 1:1 for a thumbnail, 3:2 for a header. */
export const STILL_RATIOS = { thumbnail: [1, 1], header: [3, 2] } as const;

/** A still of `spec`, `width` pixels wide, at a thumbnail's 1:1 or a header's 3:2, for writing into an event's media. */
export function coverStill(spec: CoverSpec, kind: keyof typeof STILL_RATIOS, width = 1200) {
	const [rw, rh] = STILL_RATIOS[kind];
	const still = canvas(width, Math.round((width * rh) / rw));
	drawCover(context(still), still.width, still.height, spec);

	return still;
}
