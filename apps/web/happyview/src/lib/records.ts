// What our record scripts share. HappyView runs one on every record Jetstream brings, from any account, before anything
// checks the record against its lexicon, so a script reads the record as plain JSON and checks the type of every field
// it keeps. An empty object passes where a list is checked by its items, and 5.0 passes as an integer, so records
// already in the store still pass.
import type { RecordEvent } from 'happyview:ctx';
import log from 'internal.logging';
import { byteLength } from './checks';
import type { ProjectView } from './directory';

/** A JSON object, as a record holds one. */
export type Fields = { [key: string]: Json };

/** A record as a script hands it back: JSON, where HappyView leaves out a field that's undefined, as JSON.stringify does. */
export type Kept = { [key: string]: Json | undefined | Kept | Kept[] };

/**
 * What one of our record scripts decides: `true` keeps the record as it came, an object is kept in its place, null skips
 * it. `Value` narrows the object, to plain Fields for one with no undefined fields to leave out.
 */
export type Decision<Value extends Kept = Kept> = true | Value | null;

/** The event's record as the JSON it arrived as. Throws on a delete, which has none. */
export function recordOf(input: RecordEvent): Fields {
	if (input.record === null) throw new Error('no record');

	// SAFETY: HappyView hands a record script the record as the JSON object it arrived as, whatever its lexicon says.
	return input.record as Fields;
}

/** Logs why the script skipped the record at `uri`, and skips it. */
export function skip(uri: string, reason: string): null {
	log.info(`skipped ${uri}: ${reason}`, { uri, reason });

	return null;
}

/** A string, without typeof. */
export const isString = (value: Json | undefined): value is string =>
	Object.prototype.toString.call(value) === '[object String]';

/** JSON.parse reads 5 and 5.0 as the same number, so either is an integer here. */
export const isInteger = (value: Json | undefined): value is number => Number.isInteger(value);

/** A JSON object or array: the only JSON values Object() hands back unchanged. */
export const isObject = (value: Json | undefined): value is Fields => value !== null && value === Object(value);

export const isArray = (value: Json | undefined): value is Json[] => Array.isArray(value);

/** Whether `value` is absent or passes `check`. A JSON null is there, and fails every check. */
export const optional = (check: (value: Json) => boolean, value: Json | undefined): boolean =>
	value === undefined || check(value);

/**
 * A check for a JSON array whose items all pass `check`. An empty object passes too, since records already in the store
 * hold one where an empty list goes, and the queries read it as an empty list.
 */
export const isList =
	(check: (item: Json) => boolean) =>
	(value: Json | undefined): boolean =>
		isArray(value) ? value.every(check) : isObject(value) && Object.keys(value).length === 0;

export const isStrings = isList(isString);

/** A fee level, which only has to have a string tier when it has one. */
export const isFee = (value: Json): boolean => isObject(value) && optional(isString, value.tier);

/**
 * Whether `value` is at most `max` UTF-8 bytes long, as a lexicon's maxLength counts. A UTF-16 code unit takes one to
 * three, so only a string between those bounds is counted.
 */
const fits = (value: string, max: number) =>
	value.length * 3 <= max || (value.length <= max && byteLength(value) <= max);

/** `value` when it's a string, and at most `max` UTF-8 bytes long when there's a max. */
export const text = (value: Json | undefined, max?: number): string | undefined =>
	isString(value) && (max === undefined || fits(value, max)) ? value : undefined;

/**
 * Whether `account` manages `project`. The project record script keeps an empty object as an empty list of managers,
 * and managers that aren't a list count as none.
 */
export const managedBy = (project: ProjectView, account: string): boolean => {
	const { managers } = project.record;

	return isArray(managers) && managers.includes(account);
};
