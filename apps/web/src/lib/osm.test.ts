import { expect, it } from 'vitest';
import { osmShort, osmUrl, parseOsmElement } from './osm.ts';

it.each([
	'N123',
	'n123',
	'node/123',
	'osm:node:123',
	' https://www.openstreetmap.org/node/123 ',
	'http://openstreetmap.org/node/123/'
])('reads %j as node 123', (text) => {
	expect(parseOsmElement(text)).toEqual({ elementType: 'node', elementId: 123 });
});

it('reads ways and relations, and writes each in short form', () => {
	expect(parseOsmElement('way/279780209')).toEqual({ elementType: 'way', elementId: 279_780_209 });
	expect(osmShort({ elementType: 'way', elementId: 279_780_209 })).toBe('W279780209');
	expect(osmShort(parseOsmElement('R42')!)).toBe('R42');
	expect(osmUrl(parseOsmElement('W279780209')!)).toBe('https://www.openstreetmap.org/way/279780209');
});

it.each(['', 'node', '123', 'X123', 'nodes/123', 'node/0', 'node/-1', 'node/1.5', `N${'9'.repeat(20)}`, 'N123 x'])(
	'refuses %j',
	(text) => {
		expect(parseOsmElement(text)).toBeNull();
	}
);
