<script lang="ts">
	import { drawCover, mono, type CoverSpec, type Pointer } from './render.ts';

	/**
	 * A generated cover (LOC-1260), drawn on a canvas at the size of its box: as a `header` it's 3:2, as a `thumbnail` 1:1, and as a `banner` (an event page's, with its name set on it) 3:1, or 4:3 on a phone.
	 * It leans toward the pointer while it's over the cover and eases back when it leaves. It holds still under
	 * reduced motion, or with `still` (the viewer's own "cover motion off"). It's a picture of nothing in particular,
	 * so screen readers pass over it; the title beside it says what it's for. It fills its box's width, so a box around it
	 * sets its size: a width in `class` loses to its own `w-full`.
	 */
	let { cover, kind = 'header', still = false, class: extra = '' }: { cover: CoverSpec; kind?: 'header' | 'thumbnail' | 'banner'; still?: boolean; class?: string } = $props();

	/** Where the pointer is over the cover, 0 to 1, and whether it's over it at all. */
	type Aim = { x: number; y: number; on: boolean };

	let box = $state<HTMLCanvasElement>();

	// Where the pointer is (0 to 1) and how far the cover has eased toward it.
	let target: Aim = { x: 0.5, y: 0.5, on: false };

	let ptr: Pointer | null = null;

	let frame = 0;

	function paint() {
		if (!box) return;
		const { width, height } = box.getBoundingClientRect();

		if (!width || !height) return;
		const dpr = Math.min(2, devicePixelRatio || 1);
		const w = Math.round(width * dpr);
		const h = Math.round(height * dpr);

		if (box.width !== w || box.height !== h) {
			box.width = w;
			box.height = h;
		}

		const g = box.getContext('2d');

		if (!g) return;
		g.setTransform(dpr, 0, 0, dpr, 0, 0);
		drawCover(g, width, height, cover, ptr);
	}

	// One step of easing toward the pointer, or back to rest; it stops asking for frames once it's settled.
	function step() {
		frame = 0;
		const k = ptr?.k ?? 0;
		const goal = target.on ? 1 : 0;
		const next = k + (goal - k) * 0.12;
		const x = (ptr?.x ?? 0.5) + (target.x - (ptr?.x ?? 0.5)) * 0.2;
		const y = (ptr?.y ?? 0.5) + (target.y - (ptr?.y ?? 0.5)) * 0.2;
		ptr = Math.abs(next - goal) < 0.01 && !target.on ? null : { x, y, k: next };
		paint();

		// Under a pointer that has stopped it settles too, and waits for the pointer to move again.
		const settled = target.on && Math.abs(next - goal) < 0.001 && Math.abs(x - target.x) < 0.001 && Math.abs(y - target.y) < 0.001;

		if (ptr && !settled) frame = requestAnimationFrame(step);
	}

	const moves = () => !still && !matchMedia('(prefers-reduced-motion: reduce)').matches;

	function onpointermove(event: PointerEvent) {
		if (!box || !moves()) return;
		const r = box.getBoundingClientRect();
		target = { x: (event.clientX - r.left) / r.width, y: (event.clientY - r.top) / r.height, on: true };

		if (!frame) frame = requestAnimationFrame(step);
	}

	function onpointerleave() {
		target = { ...target, on: false };

		if (!frame && ptr) frame = requestAnimationFrame(step);
	}

	$effect(() => {
		void cover.style;
		void cover.seed;
		void cover.colors;
		paint();

		// The Text style's face can still be loading on the first paint, which then draws in a fallback; draw again once it's in.
		if (cover.style === 'text') void document.fonts.load(`500 12px ${mono()}`).then(paint);
	});

	$effect(() => {
		if (!box) return;
		const sized = new ResizeObserver(() => paint());
		sized.observe(box);

		return () => {
			sized.disconnect();
			cancelAnimationFrame(frame);
		};
	});
</script>

<canvas
	bind:this={box}
	aria-hidden="true"
	data-cover={cover.style}
	{onpointermove}
	{onpointerleave}
	class={['block w-full bg-cover-ground', { header: 'aspect-3/2', thumbnail: 'aspect-square', banner: 'aspect-4/3 sm:aspect-3/1' }[kind], extra]}
></canvas>
