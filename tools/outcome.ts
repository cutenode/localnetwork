// What a tool's command gives its command line (each tools/*/cli.ts): the lines to print, and whether
// it passed.

/** A command's lines to print, and whether it passed. */
export type Outcome = { lines: string[]; ok: boolean };

/** Prints `outcome`'s lines and sets the exit code from whether it passed. */
export function report({ lines, ok }: Outcome): void {
	for (const line of lines) console.log(line);

	process.exitCode = ok ? 0 : 1;
}
