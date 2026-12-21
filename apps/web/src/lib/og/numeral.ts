/** Each digit, 0 to 9, as a 5x7 pixel face: a row of five cells a string, top down. */
const DIGITS = [
	['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
	['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
	['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
	['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
	['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
	['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
	['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
	['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
	['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
	['01110', '10001', '10001', '01111', '00001', '00010', '01100']
];

/**
 * `digits` (0 to 9 only) in the 5x7 face, each of its pixels `scale` grid cells across, a face pixel apart: how many
 * cells it takes across and down, and whether the cell at `x`, `y` from its top left is lit.
 */
export function numeral(digits: string, scale: number) {
	const shown = digits.split('');
	const width = (shown.length * 6 - 1) * scale;
	const height = 7 * scale;

	const lit = (x: number, y: number) => {
		if (x < 0 || y < 0 || x >= width || y >= height) return false;
		const [fx, fy] = [Math.floor(x / scale), Math.floor(y / scale)];

		return fx % 6 < 5 && DIGITS[Number(shown[Math.floor(fx / 6)])][fy][fx % 6] === '1';
	};

	return { width, height, lit };
}
