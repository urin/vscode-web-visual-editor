import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import { codeRangeChanges } from '../src/codeRanges.ts';

const parse = html => new JSDOM(html, { includeNodeLocations: true });

describe('codeRangeChanges', () => {
  it('pairs the code range of each element before an edit with the one after it', () => {
    const before = '<body><p style="left: 1px">a</p><div>b</div></body>';
    const after = '<body><p style="left: 100px">a</p><div>b</div></body>';
    const changes = codeRangeChanges(parse(before), parse(after));
    const p = changes.find(c => before.slice(c.from.start, c.from.end).startsWith('<p'));
    const div = changes.find(c => before.slice(c.from.start, c.from.end).startsWith('<div'));
    assert.equal(after.slice(p.start, p.end), '<p style="left: 100px">a</p>');
    assert.equal(after.slice(div.start, div.end), '<div>b</div>');
    assert.equal(before.slice(div.from.start, div.from.end), '<div>b</div>');
  });
  it('skips elements without a code range, such as implicit tbody', () => {
    const html = '<body><table><tr><td>a</td></tr></table></body>';
    const changes = codeRangeChanges(parse(html), parse(html));
    // body, table, tr and td
    assert.equal(changes.length, 4);
    assert.ok(changes.every(c => c.start < c.end && c.from.start < c.from.end));
  });
  it('returns undefined when the elements differ', () => {
    assert.equal(codeRangeChanges(parse('<body><p></p></body>'), parse('<body><p></p><p></p></body>')), undefined);
    assert.equal(codeRangeChanges(parse('<body><p></p></body>'), parse('<body><div></div></body>')), undefined);
  });
});
